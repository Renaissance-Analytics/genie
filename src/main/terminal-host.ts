import { fanOut } from '../core/fan-out.js';
import type { ListedPty, PtyTag } from './spawn-host-protocol.js';
import { limitRefusal } from '../core/shell-limits.js';
import type { TerminalPosition, TerminalDataPosition, TerminalStreamSnapshot } from '../core/terminal-stream.js';
import type { TerminalSpec } from '../core/workspace-move.js';

/**
 * TERMINALS — for shells, builds, services and hosted sites. **No agent has one.**
 *
 * This file exists to make that sentence enforceable rather than merely true today. The
 * previous build's failure was not a decision, it was an ORDER: `createAgentTerminal` spawned
 * a pty unconditionally about seventy lines *before* anything decided which engine an agent
 * would use, so removing the pty *engine* changed nothing a user could see — agents still held
 * ptys and still read `claude · pty` on screen.
 *
 * Three layers keep it from coming back, and none of them is "we were careful":
 *
 *  1. **The type system.** `AgentEngine` has one member, so "agent on a pty" does not compile.
 *  2. **The shape of this API.** {@link TerminalOptions} takes a workspace and a command. There
 *     is no agent parameter, so "a terminal for this agent" cannot be *expressed* — the same
 *     reasoning as `railIsCollapsed` taking only a width.
 *  3. **A counted test.** `test/no-agent-pty.test.ts` starts every provider and counts the
 *     ptys, with a positive control proving a plain terminal still spawns exactly one.
 *
 * ## The port is the seam
 *
 * The real engine is `fancy-term-host` — in-kit, on `fancy-pty` — and
 * `fancy-term-port.ts` adapts it to {@link PtyPort}. Nothing in this file knows what a pty is.
 * That keeps the no-agent rule provable without spawning anything, and keeps the engine
 * replaceable: snapshot replay, retained ptys, the detached host and the OSC-7 cwd hook are
 * the package's job, not Genie's.
 */

export interface PtySpawnOptions {
    /** The id to open it under — a window's replica mints it so its pane opens at once (the host split, P3.3e). Absent = the engine mints one. */
    id?: string | undefined;
    cwd: string;
    /**
     * What to run. **Absent means the user's own login shell**, resolved by the engine.
     *
     * Optional because `+terminal` is the common case and names no command. A required
     * command would make the ordinary thing the special case and force a default to be
     * invented here — which is how a build ends up spawning `/bin/sh` for somebody whose
     * shell is fish.
     */
    command?: string | undefined;
    /** Run `command` through the platform's shell (core/shell-launch.ts) rather than split into argv. */
    shell?: boolean | undefined;
    /** A person's own terminal, not Genie's or an agent's: it finds programs as Windows does for anyone (core/program-lookup.ts). */
    personal?: boolean | undefined;
    cols?: number | undefined;
    rows?: number | undefined;
    /**
     * Extra environment for a SUPERVISED process or a site's server (§6.6) — the service env a
     * queue worker needs to reach the managed database. Merged over the user's environment by
     * the engine. Absent for a plain shell.
     */
    env?: Readonly<Record<string, string>> | undefined;
    /** Variables of Genie's own environment it is not given (Tynn #752): taken away, not emptied. */
    without?: readonly string[] | undefined;
    /**
     * What this pty is to the window (the host split, P2.1): kept by a spawn host that outlives the window, so the next
     * window takes it back. Not the engine's: a port that runs the pty in this process ignores it.
     */
    tag?: PtyTag | undefined;
}

/** A live pty, as the engine reports it. */
export interface PtyOpened {
    id: string;
    /** 0 = not known yet: a port that creates the process elsewhere (the spawn host) reports it through `onPid`. */
    pid: number;
    shell: string;
    /** Bounded history, so a window joining a running build sees what it missed. */
    scrollback: string;
}

/**
 * What Genie asks of a pty engine.
 *
 * Deliberately smaller than `fancy-term-host`'s own `PtyBackend`: retained ptys, the detached
 * host and snapshot encryption are the package's concerns, and naming them here would invite
 * Genie to reimplement them.
 */
export interface PtyPort {
    /** Spawn, or rejoin an existing pty. */
    open(options: PtySpawnOptions): PtyOpened;
    write(id: string, data: string): boolean;
    resize(id: string, cols: number, rows: number): boolean;
    kill(id: string): boolean;
    /**
     * Every pty `kill` still waits for has ended (terminal-closing.ts), what it waits for getting at most `withinMs` more: asked
     * before the process that holds them ends. Optional: a port whose `kill` ends a pty at once has nothing to wait for.
     */
    settled?(withinMs: number): Promise<void>;
    scrollback(id: string): string | undefined;
    /** Producer-authoritative position, when this port has one. A legacy/adopted producer may remain unknown. */
    position?(id: string): TerminalPosition | null;
    /** Subscribe to output. Returns an unsubscribe. */
    onData(listener: (id: string, data: string, position?: TerminalDataPosition) => void): () => void;
    /** Subscribe to a pty ending on its own. Returns an unsubscribe. */
    onExit(listener: (id: string, exitCode: number, position?: TerminalPosition) => void): () => void;
    /** Subscribe to the shell's working directory, as the engine learns it (OSC-7). Optional: an engine without it tracks nothing. */
    onCwd?(listener: (id: string, cwd: string) => void): () => void;
    /**
     * Whether the engine still holds a live pty under this id — ASKED, not remembered, so a pty that vanished without an
     * exit event reads as gone (the supervisor's liveness check, process-supervisor.ts). Optional: an engine without it
     * leaves liveness to the exit event and the pid.
     */
    isLive?(id: string): boolean;
    /**
     * Subscribe to a pty's pid once it is known, for a port whose `open` answered 0 (the spawn host, genie#1397), with the
     * shell the engine resolved when it says one (the default shell's real name; `open` could only echo the request).
     */
    onPid?(listener: (id: string, pid: number, shell?: string) => void): () => void;
    /**
     * Subscribe to a pty that was NOT STARTED, with why, for a port whose `open` answered before it was tried (the spawn host).
     * Said just before its exit. A port that tries it inside `open` throws the reason there instead (Tynn #1303).
     */
    onRefused?(listener: (id: string, reason: string) => void): () => void;
}

export interface TerminalOptions {
    /** The id to open it under (P3.3e: a window's replica mints it). Absent = the engine mints one. */
    id?: string | undefined;
    /**
     * The workspace this terminal belongs to.
     *
     * **A workspace, never an agent.** There is no `agentId` here and there will not be one:
     * the absence is this API's half of the one rule.
     */
    workspaceId: string;
    cwd: string;
    command?: string | undefined;
    cols?: number | undefined;
    rows?: number | undefined;
    /** Extra environment: the Take Over contract (GENIE_MCP_URL / GENIE_TERMINAL_ID / GENIE_MCP_TOKEN) or a site's service env. */
    env?: Readonly<Record<string, string>> | undefined;
    /** Variables of Genie's own environment it is not given (Tynn #752). */
    without?: readonly string[] | undefined;
    /** Run `command` through the platform's shell (an agent's `manageTerminals create`). */
    shell?: boolean | undefined;
    /** A person's own terminal, not Genie's or an agent's: it finds programs as Windows does for anyone (core/program-lookup.ts). */
    personal?: boolean | undefined;
    /**
     * Counted against the workspace's terminal limit (core/shell-limits.ts) — every shell a person or an agent opens.
     * `false` for Genie's own system terminals: a Take Over of an agent, a provider login, the OS scratch shell.
     */
    limited?: boolean | undefined;
    /**
     * A THROWAWAY TERMINAL (Tynn story #378; the workspace header's Terminal button): it lives only while its window does.
     * Not listed (no tab, no panel row, not in the workspace's terminals, not handed to a new window), its working
     * directory never the workspace's last one, its pty tagged so it is never adopted, and once it is closed or ends
     * nothing of it is kept — no output, no ended record.
     */
    disposable?: boolean | undefined;
}

/** The workspace's limits a host enforces, read live (the workspace's settings can change at any moment). */
export interface TerminalLimits {
    terminals(workspaceId: string): number;
}

export interface Terminal {
    id: string;
    workspaceId: string;
    pid: number;
    shell: string;
    /** The shell's working directory as last reported (OSC-7), or absent when never reported. */
    cwd?: string;
    /** When the cwd was last reported — the newest wins for `lastCwd`. */
    cwdAt?: number;
    /** Its number in the workspace, its own while it lives: the smallest no other had when it was opened (Tynn #1855). Absent = 1. */
    number?: number;
    /** Not counted against the workspace's limit (`TerminalOptions.limited: false`). */
    unlimited?: true;
    /**
     * How it was opened (Tynn #1140: a workspace move reopens it the same way, in the carried folder). NEVER its environment:
     * an agent's `manageTerminals list` returns these records, and an environment carries tokens. Absent for one taken back
     * after a host restart (`adopt`): the pty's tag does not say.
     */
    spec?: TerminalSpec;
}

/** A terminal's own copy of its latest output, in characters (an ended one's `read`). */
const TAIL_MAX = 262_144; // 256 KiB
/** How many ended terminals keep their output for reading. */
const FINISHED_KEPT = 50;
/** How long `openReady` waits for a pty made elsewhere to say its pid before answering what it has. */
const OPEN_READY_WAIT_MS = 15_000;
interface StartSaid { readonly pid?: number; readonly shell?: string | undefined; readonly refused?: string }

export class TerminalHost {
    readonly #pty: PtyPort;
    #list: Terminal[] = [];
    readonly #changeListeners = new Set<() => void>();
    // Every change to the list goes through here, so whoever mirrors it (genie-host's windows, P3.3e) is told of each.
    get #terminals(): Terminal[] { return this.#list; }
    set #terminals(next: Terminal[]) { this.#list = next; for (const l of [...this.#changeListeners]) l(); }

    /** The list changed: a terminal opened, ended, closed, or its pid, shell or working directory came in. */
    onChange(listener: () => void): () => void {
        this.#changeListeners.add(listener);
        return () => { this.#changeListeners.delete(listener); };
    }

    /** The workspace's terminal limit; null = none. What a window's replica refuses by before it asks (P3.3e). */
    limitFor(workspaceId: string): number | null {
        return this.#limits ? this.#limits.terminals(workspaceId) : null;
    }
    readonly #writeListeners = new Set<(id: string, data: string) => void>();
    /** Something was entered in a terminal, by the person or by an agent. */
    onWrite(listener: (id: string, data: string) => void): () => void {
        this.#writeListeners.add(listener);
        return () => { this.#writeListeners.delete(listener); };
    }
    readonly #dataListeners = new Set<(id: string, data: string, position?: TerminalDataPosition) => void>();
    readonly #exitListeners = new Set<(id: string, exitCode: number, position?: TerminalPosition) => void>();
    #cwdClock = 0;
    /** Each live terminal's latest output (its tail), kept here: the engine forgets a process's scrollback when it ends. */
    readonly #tails = new Map<string, string>();
    /** Live disposable terminals (`TerminalOptions.disposable`): never in the list, nothing kept once they are gone. */
    readonly #disposable = new Map<string, Terminal>();
    /** Terminals that ended: their last output and exit code, for a `read` after the fact — the newest FINISHED_KEPT. */
    readonly #finished = new Map<string, { workspaceId: string; exitCode: number; text: string }>();

    readonly #limits: TerminalLimits | null;

    constructor(pty: PtyPort, limits: TerminalLimits | null = null) {
        this.#pty = pty;
        this.#limits = limits;

        this.#pty.onData((id, data, position) => {
            const tail = (this.#tails.get(id) ?? '') + data;
            this.#tails.set(id, tail.length > TAIL_MAX ? tail.slice(-TAIL_MAX) : tail);
            // Each listener on its own (core/fan-out.ts): one that throws never reaches the engine's flush (a lost exit).
            fanOut(this.#dataListeners, position ? [id, data, position] : [id, data], 'terminal data');
        });

        // A pty made elsewhere (the spawn host under genie-host) says its pid and shell after `open` answered: kept here.
        this.#pty.onPid?.((id, pid, shell) => {
            const scratch = this.#disposable.get(id);
            if (scratch) { this.#disposable.set(id, { ...scratch, pid, ...(shell ? { shell } : {}) }); return; }
            this.#terminals = this.#terminals.map((t) => (t.id === id ? { ...t, pid, ...(shell ? { shell } : {}) } : t));
        });

        this.#pty.onCwd?.((id, cwd) => {
            // A report for a terminal this host does not know is ignored, not a throw.
            this.#terminals = this.#terminals.map((t) => (t.id === id ? { ...t, cwd, cwdAt: ++this.#cwdClock } : t));
        });

        this.#pty.onExit((id, exitCode, position) => {
            /*
             * FORGET IT FIRST, then tell anybody watching.
             *
             * A shell that ends on its own — `exit`, a build finishing, a crash — has to leave
             * the list, or the count keeps a dead terminal in it forever and `closeWorkspace`
             * later tries to kill something that is already gone. Removing it before the
             * listeners run means a listener that asks `list()` sees the truth rather than the
             * state from a moment ago.
             */
            // A disposable terminal leaves nothing behind: no output, no ended record (Tynn story #378).
            if (this.#disposable.delete(id)) {
                this.#tails.delete(id);
                fanOut(this.#exitListeners, position ? [id, exitCode, position] : [id, exitCode], 'terminal exit');
                return;
            }
            // Its output and exit code stay readable (an agent's command that finished before it could look).
            const ended = this.#terminals.find((t) => t.id === id);
            if (ended) {
                this.#finished.set(id, { workspaceId: ended.workspaceId, exitCode, text: this.#pty.scrollback(id) || this.#tails.get(id) || '' });
                while (this.#finished.size > FINISHED_KEPT) this.#finished.delete(this.#finished.keys().next().value!);
            }
            this.#tails.delete(id);
            this.#terminals = this.#terminals.filter((t) => t.id !== id);
            fanOut(this.#exitListeners, position ? [id, exitCode, position] : [id, exitCode], 'terminal exit');
        });
    }

    /** How many terminals are open. **Never** a source for agent capacity. */
    get count(): number {
        return this.#terminals.length;
    }

    list(): readonly Terminal[] {
        return this.#terminals;
    }

    /** The workspace's most recently reported shell directory (§6.5 cwd resume), or `null` — never a guess. */
    lastCwd(workspaceId: string): string | null {
        const reported = this.#terminals.filter((t) => t.workspaceId === workspaceId && t.cwd !== undefined);
        if (reported.length === 0) return null;
        return reported.reduce((a, b) => ((a.cwdAt ?? 0) >= (b.cwdAt ?? 0) ? a : b)).cwd ?? null;
    }

    /**
     * Why one more terminal would be refused in this workspace — its limit and what is running — or `null` while there is
     * room. Asked BEFORE anyone is asked to approve one (an agent's `manageTerminals create`), so nobody approves a refusal.
     */
    refusal(workspaceId: string): string | null {
        if (!this.#limits) return null;
        const running = this.#terminals.filter((t) => t.workspaceId === workspaceId && !t.unlimited);
        return limitRefusal('terminals', this.#limits.terminals(workspaceId), running.map((t) => `${t.shell.split(/[\\/]/).pop() || t.shell} (pid ${t.pid})`));
    }

    /** The smallest number no terminal of the workspace has, from `from` on. */
    #freeNumber(workspaceId: string, from = 1): number {
        const taken = new Set(this.#terminals.filter((t) => t.workspaceId === workspaceId).map((t) => t.number ?? 1));
        let n = from;
        while (taken.has(n)) n += 1;
        return n;
    }

    open(options: TerminalOptions): PtyOpened {
        // THE LIMIT (beta.33): refused before anything is spawned, in the limit's own words.
        if (options.limited !== false) {
            const refused = this.refusal(options.workspaceId);
            if (refused) throw new Error(refused);
        }
        const number = options.disposable ? 1 : this.#freeNumber(options.workspaceId), numbered = number > 1 ? { number } : {};
        const opened = this.#pty.open({
            ...(options.id ? { id: options.id } : {}),
            cwd: options.cwd,
            command: options.command,
            ...(options.shell ? { shell: true } : {}),
            ...(options.personal ? { personal: true } : {}),
            ...(options.cols === undefined ? {} : { cols: options.cols }),
            ...(options.rows === undefined ? {} : { rows: options.rows }),
            ...(options.env === undefined ? {} : { env: options.env }),
            ...(options.without === undefined ? {} : { without: options.without }),
            // What it is to the window: the NEXT window adopts it by this (the host split, P2.1) — never a disposable one.
            tag: { kind: 'terminal', workspaceId: options.workspaceId, shell: options.command ?? '', ...(options.disposable ? { disposable: true as const } : {}), ...numbered },
        });

        const spec: TerminalSpec = { cwd: options.cwd, ...(options.command ? { command: options.command } : {}), ...(options.personal ? { personal: true } : {}), limited: options.limited !== false };
        const terminal: Terminal = { id: opened.id, workspaceId: options.workspaceId, pid: opened.pid, shell: opened.shell, ...numbered, ...(options.limited === false ? { unlimited: true as const } : {}), spec };
        if (options.disposable) {
            this.#disposable.set(opened.id, terminal);
            return opened;
        }

        this.#terminals = [...this.#terminals, terminal];
        return opened;
    }

    /**
     * `open`, answered once the terminal's pid and shell are known (the host split, P2.1). Under genie-host the pty is made
     * in another process, so `open` answers before it exists (pid 0, the shell only as asked). Whoever ASKS for a terminal
     * — the person's tab, an agent's `manageTerminals create` — gets the real ones, or the reason it was not started, thrown
     * (Tynn #1303). A pty that ends first answers pid 0, and one whose pid never comes answers what it has after
     * OPEN_READY_WAIT_MS: never a hang.
     */
    async openReady(options: TerminalOptions): Promise<PtyOpened> {
        const starts = this.#watchStarts();
        try {
            const opened = this.open(options);
            if (opened.pid > 0 || !this.#pty.onPid) return opened;
            const said = await starts.of(opened.id);
            if (said.refused !== undefined) throw new Error(said.refused);
            return said.pid === undefined ? opened : { ...opened, pid: said.pid, shell: said.shell || opened.shell };
        } finally {
            starts.off();
        }
    }

    /**
     * Why the terminal just opened was not started, or `null` once it was (Tynn #1303). For a caller of `open` that has something
     * to do with the id first; asked in the same turn as `open`.
     */
    async startRefusal(id: string): Promise<string | null> {
        if (!this.#pty.onPid || (this.#terminals.find((t) => t.id === id) ?? this.#disposable.get(id))?.pid !== 0) return null;
        const starts = this.#watchStarts();
        try { return (await starts.of(id)).refused ?? null; } finally { starts.off(); }
    }

    /** What the port says of ptys being started: the first of a pid, a refusal, or an end. */
    #watchStarts(): { of(id: string): Promise<StartSaid>; off(): void } {
        const said = new Map<string, StartSaid>();
        let wake: (() => void) | null = null;
        const say = (id: string, what: StartSaid): void => { if (!said.has(id)) { said.set(id, what); wake?.(); } };
        const offs = [
            this.#pty.onPid?.((id, pid, shell) => say(id, { pid, shell })),
            this.#pty.onRefused?.((id, refused) => say(id, { refused })),
            this.#pty.onExit((id) => say(id, {})),
        ];
        return {
            of: async (id) => {
                const deadline = Date.now() + OPEN_READY_WAIT_MS;
                while (!said.has(id) && Date.now() < deadline) {
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
                        wake = () => { clearTimeout(timer); resolve(); };
                    });
                    wake = null;
                }
                return said.get(id) ?? {};
            },
            off: () => { for (const off of offs) off?.(); },
        };
    }

    /**
     * Every one of these answers `false` for an id it does not have, rather than throwing.
     *
     * A renderer holding a stale id is ordinary — a window that was open when the terminal
     * closed. `false` is something it can act on; a throw from an IPC handler is an unhandled
     * rejection in the main process.
     */
    write(id: string, data: string): boolean {
        if (!this.#has(id) || !this.#pty.write(id, data)) return false;
        fanOut(this.#writeListeners, [id, data], 'terminal input');
        return true;
    }

    resize(id: string, cols: number, rows: number): boolean {
        if (!this.#has(id)) return false;
        return this.#pty.resize(id, cols, rows);
    }

    scrollback(id: string): string | undefined {
        if (!this.#has(id)) return this.#finished.get(id)?.text;
        // A port that runs the pty elsewhere (the spawn host over a link) holds none: this host's own tail is it.
        return this.#pty.scrollback(id) ?? this.#tails.get(id);
    }

    /** A terminal that ENDED: whose it was and how it ended. `null` for a live one and for one this host never had. */
    finished(id: string): { workspaceId: string; exitCode: number } | null {
        const f = this.#finished.get(id);
        return f ? { workspaceId: f.workspaceId, exitCode: f.exitCode } : null;
    }

    /** JOIN a running terminal (§6.5 multi-attach): what it has shown so far, and whose it is. Null for an id this host does not have. */
    attach(id: string): { id: string; pid: number; shell: string; workspaceId: string; scrollback: string } | null {
        const t = this.#terminals.find((x) => x.id === id) ?? this.#disposable.get(id);
        if (!t) return null;
        return { id: t.id, pid: t.pid, shell: t.shell, workspaceId: t.workspaceId, scrollback: this.#pty.scrollback(id) ?? this.#tails.get(id) ?? '' };
    }

    /** Stream-only snapshot: the native attach result keeps its established shape. */
    streamSnapshot(id: string): TerminalStreamSnapshot | null {
        const attached = this.attach(id);
        return attached ? { id, tail: attached.scrollback, ...(this.#pty.position?.(id) ?? { epoch: null, endOffset: null }) } : null;
    }

    /**
     * A live terminal a previous window opened, found under genie-host (the host split, P2.1): taken back with what it
     * printed, so the panel reopens on it. A pty that is not a terminal (a supervised process) is the supervisor's.
     */
    adopt(pty: ListedPty): void {
        if (pty.tag?.kind !== 'terminal') return;
        // A disposable terminal is never taken back (Tynn story #378): it ended with its window.
        if (pty.tag.disposable) return;
        if (this.#has(pty.id)) return;
        const number = this.#freeNumber(pty.tag.workspaceId, pty.tag.number);
        this.#terminals = [...this.#terminals, { id: pty.id, workspaceId: pty.tag.workspaceId, pid: pty.pid, shell: pty.shell || pty.tag.shell || 'shell', ...(number > 1 ? { number } : {}) }];
        this.#tails.set(pty.id, pty.scrollback.length > TAIL_MAX ? pty.scrollback.slice(-TAIL_MAX) : pty.scrollback);
    }

    close(id: string): boolean {
        if (!this.#has(id)) return false;

        if (this.#disposable.delete(id)) {
            this.#tails.delete(id);
            this.#pty.kill(id);
            return true;
        }
        this.#pty.kill(id);
        this.#terminals = this.#terminals.filter((t) => t.id !== id);
        return true;
    }

    /**
     * Close every terminal in one workspace, and nothing outside it.
     *
     * Hibernating a workspace stops its work; it must not reach into another's. The same
     * scoping discipline as `killTree` taking only this session's own pids — on a machine
     * running a dozen agents, the difference is stopping one thing or stopping the room.
     */
    closeWorkspace(workspaceId: string): number {
        for (const scratch of [...this.#disposable.values()]) if (scratch.workspaceId === workspaceId) this.close(scratch.id);
        const mine = this.#terminals.filter((t) => t.workspaceId === workspaceId);
        for (const terminal of mine) this.#pty.kill(terminal.id);
        this.#terminals = this.#terminals.filter((t) => t.workspaceId !== workspaceId);
        return mine.length;
    }

    /**
     * Close everything, for a real quit or an upgrade.
     *
     * §7.1: an upgrade jammed on 31 orphaned `OpenConsole.exe` processes with no error message
     * at all, because nothing reaped what the app had spawned.
     */
    closeAll(): number {
        for (const id of [...this.#disposable.keys()]) this.close(id);
        const all = this.#terminals;
        for (const terminal of all) this.#pty.kill(terminal.id);
        this.#terminals = [];
        return all.length;
    }

    /** Subscribe to output from any terminal. Returns an unsubscribe. */
    onData(listener: (id: string, data: string, position?: TerminalDataPosition) => void): () => void {
        this.#dataListeners.add(listener);
        return () => this.#dataListeners.delete(listener);
    }

    /** Subscribe to any terminal ending. Returns an unsubscribe. */
    onExit(listener: (id: string, exitCode: number, position?: TerminalPosition) => void): () => void {
        this.#exitListeners.add(listener);
        return () => this.#exitListeners.delete(listener);
    }

    #has(id: string): boolean {
        return this.#disposable.has(id) || this.#terminals.some((t) => t.id === id);
    }
}
