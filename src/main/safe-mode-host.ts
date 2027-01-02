import { renameOver, renameOverSync } from '../core/atomic-rename.js';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crashCause } from '../core/crash-record.js';
import {
    ALIVE_FILE, ALIVE_PREV_FILE, CLEAN_EXIT_FILE, NOT_SAFE, SAFE_MODE_FILE, UNKNOWN_CAUSE,
    bootDecision, nextOrder, orderIsStale, parseAlive, parseCleanExit, parseRecord,
    type ComingBack, type SafeModeItem, type SafeModeRecord, type SafeModeView, type SuddenEnds,
} from '../core/safe-mode.js';

/** Where a start keeps what it replaced, until it serves (Tynn #1852). */
const asideOf = (dir: string, name: string): string => join(dir, `${name}.before`);

type Beat = { at: number; pid: number; agents: string[]; midTurn?: string[] };

/**
 * SAFE MODE, GENIE-HOST'S (Tynn #386; core/safe-mode.ts has the rules). Opened ONCE by the host at its boot, right after
 * it holds the endpoint (a second host that exits never touches the marker): the marker is read (and removed once this host serves), the record
 * written, and from then on every automatic start in the host asks `active()` — the mail wake and IssueWatch's push, the
 * flows' clocks, the scheduled tasks, the process book's restore, the sites, the engines — and the window's boot restore
 * asks it over the engine link. Leaving re-arms the clocks (the host's listener) and starts nothing.
 *
 * Every write is small and synchronous: at boot before anything starts, and at the end as the very last step. The beat is
 * too, except in genie-host (`asyncBeat`, Tynn #538): there a synchronous write held the host's thread 233 ms under a
 * build's disk load (the UI-lag row, Windows), so its beat is written off the thread, in order, each file atomically.
 */
export class SafeMode {
    readonly #dir: string;
    readonly #now: () => number;
    readonly #pid: number;
    readonly #log: (line: string) => void;
    #record: SafeModeRecord;
    #view: SafeModeView;
    readonly #listeners = new Set<(view: SafeModeView) => void>();
    #asyncBeat = false;

    private constructor(dir: string, now: () => number, pid: number, log: (line: string) => void, record: SafeModeRecord, view: SafeModeView) {
        this.#dir = dir;
        this.#now = now;
        this.#pid = pid;
        this.#log = log;
        this.#record = record;
        this.#view = view;
    }

    static open(runtimeDir: string, options: { readonly now?: () => number; readonly pid?: number; readonly log?: (line: string) => void; readonly cause?: () => string; readonly asyncBeat?: boolean; readonly machineBootedAt?: () => number; readonly untilServed?: string; readonly unattended?: boolean } = {}): SafeMode {
        const now = options.now ?? Date.now;
        const log = options.log ?? (() => {});
        mkdirSync(runtimeDir, { recursive: true });
        const read = (name: string): string | null => { try { return readFileSync(join(runtimeDir, name), 'utf8'); } catch { return null; } };
        const marker = parseCleanExit(read(CLEAN_EXIT_FILE));
        // Signed by a boot of THIS build that never served (below): that boot is the last run, and it did not end cleanly.
        const cleanExit = marker !== null && options.untilServed !== undefined && marker.boot?.build === options.untilServed ? null : marker;
        let causeRead: string | null = null;
        const causeOf = (): string => {
            if (causeRead !== null) return causeRead;
            try { causeRead = options.cause ? options.cause() : UNKNOWN_CAUSE; } catch { causeRead = UNKNOWN_CAUSE; }
            return causeRead;
        };
        let bootedAt: number | undefined;
        try { bootedAt = options.machineBootedAt?.(); } catch { bootedAt = undefined; }
        const before = parseRecord(read(SAFE_MODE_FILE));
        const decision = bootDecision({
            cleanExit,
            record: before,
            alive: parseAlive(read(ALIVE_FILE)) ?? parseAlive(read(ALIVE_PREV_FILE)),
            now: now(),
            ...(options.unattended === true ? { unattended: true } : {}),
            ...(bootedAt !== undefined ? { machineBootedAt: bootedAt } : {}),
            // Only a run that ended with no record of its own: a hang or an exit code is a crash whatever followed it.
            ...(options.cause ? { leftATrace: () => { const c = causeOf(); return c !== crashCause(null) && c !== UNKNOWN_CAUSE; } } : {}),
        });
        // THE CAUSE (cut 3: crash-records.ts `previousRunCause`), read only for a run that did not end cleanly: a kept crash
        // loop after a clean end has no record of its own to read. Never fatal: an unreadable cause is the unknown one.
        let cause = UNKNOWN_CAUSE;
        if (decision.active && cleanExit === null && options.cause) cause = causeOf();
        const view: SafeModeView = decision.active
            ? { active: true, at: decision.at, cause, crashLoop: decision.crashLoop, agents: [...decision.agents], processes: [], sites: [], ...(options.unattended === true ? { unattended: true as const } : {}) }
            : NOT_SAFE;
        const mode = new SafeMode(runtimeDir, now, options.pid ?? process.pid, log, decision.record, view);
        mode.#asyncBeat = options.asyncBeat === true;
        mode.#comingBack = decision.comingBack ?? null;
        mode.#unattended = options.unattended === true;
        // Each start says what is true here now, with an order of its own: Tynn may have the word of a machine this workstation
        // was moved to for a while, and would drop an older one of this machine for good.
        mode.#changed();
        // REMOVED AT BOOT: from here on, only this run's own clean end can write it again. genie-host removes it once it SERVES
        // (`untilServed`, its build; Tynn #1153): until then it is signed, so that a launcher that ends this host and starts
        // the build before it finds that build's clean end still there.
        mode.#starting = options.untilServed !== undefined;
        if (cleanExit !== null && options.untilServed !== undefined) {
            mode.#holdsMarker = true;
            mode.#replace(CLEAN_EXIT_FILE, { at: cleanExit.at, reason: cleanExit.reason, pid: cleanExit.pid, boot: { pid: mode.#pid, build: options.untilServed, at: now() } });
        } else if (!mode.#starting || !mode.#putAside(CLEAN_EXIT_FILE)) rmSync(join(runtimeDir, CLEAN_EXIT_FILE), { force: true });
        if (mode.#starting) mode.#replace(SAFE_MODE_FILE, mode.#record);
        else mode.#writeRecord();
        if (view.active) log(`safe mode: the last run did not end cleanly${decision.crashLoop ? ' (a crash loop: kept until the person leaves it)' : ''}; nothing starts by itself`);
        if (mode.#comingBack) log(`the last run did not end cleanly; its ${mode.#comingBack.running.length} agents go on by themselves (${mode.#comingBack.midTurn.length} mid-turn)`);
        return mode;
    }

    #unattended = false;
    #changed(): void {
        if (this.#unattended) this.#record = { ...this.#record, changedAt: nextOrder(this.#record, this.#now()) };
    }
    /** What Tynn is told of this machine (Tynn #1650); `null` = it is a person's own computer. */
    suddenEnds(): SuddenEnds | null {
        if (this.#unattended && orderIsStale(this.#record, this.#now())) { this.#changed(); this.#writeRecord(); }
        if (!this.#unattended) return null;
        const order = this.#record.changedAt ?? 0;
        // An end is never after the change it made: one that is, is from a clock that has been put back since.
        return { order, safeMode: this.#view.active, ends: this.#record.uncleanEnds.map((at) => Math.min(at, order)) };
    }

    /** Tynn took the one of this order. */
    told(order: number): void {
        if (!this.#unattended || order <= (this.#record.toldOrder ?? 0)) return;
        this.#record = { ...this.#record, toldOrder: order };
        this.#writeRecord();
    }

    #comingBack: ComingBack | null = null;
    /** Who one sudden end of a cloud workstation cut off (Tynn #1618); `null` = there was none, or safe mode holds them. */
    comingBack(): ComingBack | null { return this.#comingBack; }

    /** The run before this one's marker, kept until this host serves. */
    #holdsMarker = false;

    /** This host serves from now on: the marker of the run before it goes, and an end without its own is a crash. */
    served(): void {
        this.#starting = false;
        for (const name of this.#aside.keys()) rmSync(asideOf(this.#dir, name), { force: true });
        this.#aside.clear();
        if (!this.#holdsMarker) return;
        this.#holdsMarker = false;
        rmSync(join(this.#dir, CLEAN_EXIT_FILE), { force: true });
    }

    /** This process exits by itself. Before it served, and with no clean end of its own, that is a crash: it takes the marker along. */
    endedBeforeServing(): void { this.served(); }

    /** From its boot until it serves: what this start replaced is kept beside it, whole (`true`), or was not there (`false`). */
    #starting = false;
    readonly #aside = new Map<string, boolean>();

    /**
     * THE DISK DID NOT LET THIS START THROUGH (Tynn #1852): no crash, and no start either. What it replaced goes back by its name alone,
     * which needs no room, so the next start decides as this one did. Once it serves there is nothing to go back to.
     */
    neverBegan(): void {
        if (!this.#starting) return;
        this.#starting = false;
        this.#holdsMarker = false;
        for (const [name, there] of this.#aside) {
            try {
                if (there) renameOverSync(asideOf(this.#dir, name), join(this.#dir, name), { remove: () => {} });
                else rmSync(join(this.#dir, name), { force: true });
            } catch (error) { this.#log(`safe mode: ${name} could not be put back: ${error instanceof Error ? error.message : String(error)}`); }
        }
        this.#aside.clear();
    }

    /** `false`: what was there could not be moved and is still in its place. */
    #putAside(name: string): boolean {
        try {
            renameOverSync(join(this.#dir, name), asideOf(this.#dir, name), { remove: () => {} });
            this.#aside.set(name, true);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
            this.#aside.set(name, false);
        }
        return true;
    }

    /** `#writeAtomic`, with what was there put aside. Where the new one cannot be put in its place the old one is there again. */
    #replace(name: string, value: unknown): void {
        if (this.#writeAtomic(name, value, () => { this.#putAside(name); }) || this.#aside.get(name) !== true) return;
        this.#aside.delete(name);
        try { renameOverSync(asideOf(this.#dir, name), join(this.#dir, name), { remove: () => {} }); } catch (error) { this.#log(`safe mode: ${name} could not be put back: ${error instanceof Error ? error.message : String(error)}`); }
    }

    active(): boolean {
        return this.#view.active;
    }

    view(): SafeModeView {
        return this.#view;
    }

    /** "Leave safe mode": automatic behaviour is back; nothing is started here. Kept on disk, so a crash loop ends too. */
    leave(): SafeModeView {
        if (!this.#view.active) return this.#view;
        this.#record = { ...this.#record, kept: false };
        this.#changed();
        this.#writeRecord();
        this.#view = NOT_SAFE;
        this.#log('safe mode: left by the person; automatic starts are back on');
        this.#emit();
        return this.#view;
    }

    onChange(listener: (view: SafeModeView) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** A kept process or a site this start held down: listed on the banner with its own Start. */
    hold(kind: 'process' | 'site', item: SafeModeItem): void {
        if (!this.#view.active) return;
        const list = kind === 'process' ? this.#view.processes : this.#view.sites;
        if (list.some((x) => x.id === item.id)) return;
        this.#view = kind === 'process' ? { ...this.#view, processes: [...list, item] } : { ...this.#view, sites: [...list, item] };
        this.#emit();
    }

    /** The agents a quit or an upgrade recorded (kept, not acted on): added to those the last beat saw running. One cut off mid-turn is on both records (Tynn #841). */
    wasRunning(agents: readonly string[]): void {
        if (!this.#view.active) return;
        const more = [...new Set(agents)].filter((a) => !this.#view.agents.includes(a));
        if (more.length === 0) return;
        this.#view = { ...this.#view, agents: [...this.#view.agents, ...more] };
        this.#emit();
    }

    /**
     * The host's sign of life: when, and which agents have a session. What the next start reads if this run dies. The one
     * before it is kept beside it (written first, atomically too), so a kill that cuts this write leaves a good one to read.
     */
    beat(agents: readonly string[], midTurn?: readonly string[]): void {
        const now: Beat = { at: this.#now(), pid: this.#pid, agents: [...agents], ...(midTurn ? { midTurn: [...midTurn] } : {}) };
        if (this.#asyncBeat) {
            // OFF THE THREAD (Tynn #538): the latest beat waits for the one being written; beats meanwhile fold into it.
            this.#pendingBeat = now;
            this.#draining ??= this.#drain();
            return;
        }
        if (this.#lastAlive !== null) this.#writeAtomic(ALIVE_PREV_FILE, this.#lastAlive);
        this.#writeAtomic(ALIVE_FILE, now);
        this.#lastAlive = now;
    }
    #lastAlive: Beat | null = null;
    #pendingBeat: Beat | null = null;
    #draining: Promise<void> | null = null;
    #temp = 0;

    /** Resolves once every beat so far is written. */
    flush(): Promise<void> {
        return this.#draining ?? Promise.resolve();
    }

    async #drain(): Promise<void> {
        try {
            while (this.#pendingBeat !== null) {
                const next = this.#pendingBeat;
                this.#pendingBeat = null;
                // The previous record first, then this one: a kill between them leaves the previous whole in both.
                if (this.#lastAlive !== null) await this.#writeAtomicAsync(ALIVE_PREV_FILE, this.#lastAlive);
                await this.#writeAtomicAsync(ALIVE_FILE, next);
                this.#lastAlive = next;
            }
        } finally {
            this.#draining = null;
        }
    }

    async #writeAtomicAsync(name: string, value: unknown): Promise<void> {
        const file = join(this.#dir, name);
        this.#temp += 1;
        const temp = `${file}.${this.#pid}.${this.#temp}.tmp`;
        try {
            await writeFile(temp, JSON.stringify(value), 'utf8');
            await renameOver(temp, file);
        } catch (error) {
            await rm(temp, { force: true }).catch(() => {});
            this.#log(`safe mode: ${name} could not be written: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** The LAST step of the host's own end. Synchronous: the process exits right after it. */
    writeCleanExit(reason: string): void {
        this.#holdsMarker = false;
        this.served();
        try {
            writeFileSync(join(this.#dir, CLEAN_EXIT_FILE), JSON.stringify({ at: this.#now(), reason, pid: this.#pid }), 'utf8');
        } catch (error) {
            this.#log(`safe mode: the clean-exit marker could not be written: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    #writeRecord(): void {
        this.#writeAtomic(SAFE_MODE_FILE, this.#record);
    }

    /** `false`: it is not written; said in the log. */
    #writeAtomic(name: string, value: unknown, before?: () => void): boolean {
        const file = join(this.#dir, name);
        const temp = `${file}.${this.#pid}.tmp`;
        try {
            writeFileSync(temp, JSON.stringify(value), 'utf8');
            before?.();
            renameOverSync(temp, file);
            return true;
        } catch (error) {
            rmSync(temp, { force: true });
            this.#log(`safe mode: ${name} could not be written: ${error instanceof Error ? error.message : String(error)}`);
            return false;
        }
    }

    #emit(): void {
        for (const listener of [...this.#listeners]) {
            try { listener(this.#view); } catch { /* a listener's fault is its own */ }
        }
    }
}
