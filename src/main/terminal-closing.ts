import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { basename } from 'node:path';

/**
 * CODEX GETS TO CLOSE PROPERLY WHEN ITS TERMINAL IS CLOSED (Linux; Tynn #1310). Ending a terminal ends what runs in it at once.
 * Codex, typed at the prompt, is first asked to quit the way a person asks it: Ctrl-C, until it is gone. The shell is held until
 * Codex has closed, so Codex can finish properly. Then the terminal ends as any other does.
 *
 * Only where that is certain: this terminal's own bash or zsh, Codex in front, and Codex the shell's ONLY child. Anything else,
 * and anything that cannot be read, closes at once.
 *
 * Every way out of `hold` ends the terminal and lets the shell go on. Should this process die instead,
 * the pty's helper sees its controller gone and ends the shell's group itself, held or not (fancy-pty's hard_kill).
 */

export interface ProcessSeen {
    readonly pid: number;
    /** When it started (clock ticks since boot): with the pid, the same process and not a later one with its number. */
    readonly start: string;
    readonly comm: string;
    readonly state: string;
    readonly ppid: number;
    readonly pgid: number;
    readonly sid: number;
    /** The process group in front in its terminal. */
    readonly tpgid: number;
}

export interface ClosingPorts {
    /** Every process that runs now. Throws where they cannot be listed. */
    all(): ProcessSeen[];
    /** One of them; `null` = no such process any more. */
    one(pid: number): ProcessSeen | null;
    /** The name of the program it runs (`bash`), '' where that cannot be read. */
    program(pid: number): string;
    signal(pid: number, signal: 'SIGSTOP' | 'SIGCONT'): void;
}

export interface ClosingEngine {
    write(id: string, data: string): boolean;
    kill(id: string): boolean;
}

export interface TerminalCloser {
    /** End terminal `id`, whose pty is process `pid`: at once, or once Codex has quit. What the engine's kill answers. */
    close(id: string, pid: number): boolean;
    /** Whether `id` is being ended: gone for everyone but the closer. */
    closing(id: string): boolean;
    /** Every terminal being ended has ended. Codex gets no longer than `withinMs` from now. */
    settled(withinMs: number): Promise<void>;
}

/** How long Codex gets, all presses together (measured: 2.3 s at most in any state). */
export const CLOSING_LIMIT_MS = 3_000;
/** Between two presses: one may only clear the line or stop the turn. Short, for Codex takes 2 s to close after the last one it needs. */
export const CLOSING_PRESS_MS = 120;
/** How long a signal gets to show. */
export const CLOSING_SIGNAL_MS = 300;
/** What Codex gets when the process that holds the terminals ends too: with the signal's time inside the 3 s its owners give it (spawn-relay.ts, spawn-host-client.ts). */
export const CLOSING_LAST_MS = 2_400;
const LOOK_MS = 25;

const over = (p: ProcessSeen | null): boolean => p === null || p.state === 'Z' || p.state === 'X';

/** The shell of the terminal whose pty is `root`, and the Codex in front of it; `null` = close at once. */
export function codexInFront(root: number, ports: ClosingPorts): { readonly shell: ProcessSeen; readonly codex: ProcessSeen } | null {
    const table = ports.all().filter((p) => !over(p));
    const shell = table.find((p) => (p.pid === root || p.ppid === root) && p.sid === p.pid && /^(bash|zsh)$/.test(ports.program(p.pid)));
    if (shell === undefined || shell.tpgid === shell.pgid) return null;
    const children = table.filter((p) => p.ppid === shell.pid);
    const codex = children[0];
    // Codex is the shell's ONE child.
    if (codex === undefined || children.length !== 1 || codex.comm !== 'codex' || codex.pgid !== shell.tpgid) return null;
    return { shell, codex };
}

export function terminalCloser(engine: ClosingEngine, ports: ClosingPorts): TerminalCloser {
    const ending = new Map<string, Promise<void>>();
    let last = Infinity;

    const same = (was: ProcessSeen): boolean => { const now = ports.one(was.pid); return !over(now) && now!.start === was.start; };
    const until = async (end: number, seen: () => boolean): Promise<boolean> => {
        while (!seen()) {
            const left = Math.min(end, last) - Date.now();
            if (left <= 0) return false;
            await new Promise<void>((resolve) => { setTimeout(resolve, Math.min(LOOK_MS, left)); });
        }
        return true;
    };

    const hold = async (id: string, root: number, { shell, codex }: { shell: ProcessSeen; codex: ProcessSeen }): Promise<void> => {
        const end = Date.now() + CLOSING_LIMIT_MS;
        let held = false;
        const letGo = (): void => { if (held && same(shell)) ports.signal(shell.pid, 'SIGCONT'); held = false; };
        try {
            // Looked at again right before: never a process that only has the shell's number.
            if (!same(shell)) return;
            held = true;
            ports.signal(shell.pid, 'SIGSTOP');
            const stopped = await until(Date.now() + CLOSING_SIGNAL_MS, () => ports.one(shell.pid)?.state === 'T');
            // And once more with the shell held: still Codex, still alone.
            const now = stopped ? codexInFront(root, ports) : null;
            if (now === null || now.shell.start !== shell.start || now.codex.pid !== codex.pid || now.codex.start !== codex.start) { letGo(); return; }
            const gone = (): boolean => !same(codex);
            while (!gone() && Date.now() < Math.min(end, last)) {
                if (!engine.write(id, '\x03')) return;
                await until(Math.min(end, Date.now() + CLOSING_PRESS_MS), gone);
            }
        } finally {
            try { engine.kill(id); } finally {
                // The terminal's end takes the shell with it. One still there a moment later goes on.
                if (held) {
                    const give = Date.now() + CLOSING_SIGNAL_MS;
                    while (same(shell) && Date.now() < give) await new Promise<void>((resolve) => { setTimeout(resolve, LOOK_MS); });
                    letGo();
                }
            }
        }
    };

    return {
        close(id, pid) {
            if (ending.has(id)) return false;
            let found: ReturnType<typeof codexInFront> = null;
            try { found = codexInFront(pid, ports); } catch { /* cannot be read: at once */ }
            if (found === null) return engine.kill(id);
            const work = hold(id, pid, found)
                .catch((error: unknown) => { console.error(`[terminal] ${id} ended, not as asked: ${error instanceof Error ? error.message : String(error)}`); })
                .finally(() => { ending.delete(id); });
            ending.set(id, work);
            return true;
        },
        closing: (id) => ending.has(id),
        async settled(withinMs) {
            last = Math.min(last, Date.now() + withinMs);
            await Promise.all(ending.values());
        },
    };
}

/** /proc/<pid>/stat as `ProcessSeen`; `null` = not one. The name may hold spaces and brackets: it ends at the LAST ')'. */
export function parseProcessStat(stat: string): ProcessSeen | null {
    const open = stat.indexOf('('), close = stat.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    const f = stat.slice(close + 2).split(' ');
    if (f.length < 20) return null;
    return { pid: Number(stat.slice(0, open)), comm: stat.slice(open + 1, close), state: f[0]!, ppid: Number(f[1]), pgid: Number(f[2]), sid: Number(f[3]), tpgid: Number(f[5]), start: f[19]! };
}

/** This machine's, where terminals close this way; `null` elsewhere. */
export function closingPorts(platform: NodeJS.Platform = process.platform): ClosingPorts | null {
    if (platform !== 'linux') return null;
    const one = (pid: number): ProcessSeen | null => {
        try { return parseProcessStat(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return null; }
    };
    return {
        one,
        all: () => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => one(Number(name)) ?? []),
        program: (pid) => { try { return basename(readlinkSync(`/proc/${pid}/exe`)); } catch { return ''; } },
        // Never pid ≤ 1: kill(0) and kill(-1) address groups.
        signal: (pid, signal) => { if (pid > 1) process.kill(pid, signal); },
    };
}
