/** The slice of a BrowserWindow a question with a limit needs. */
export interface FrontWindow {
    isDestroyed(): boolean;
    isMinimized(): boolean;
    isVisible(): boolean;
    isAlwaysOnTop(): boolean;
    setAlwaysOnTop(on: boolean): void;
    showInactive(): void;
}

const asking = new WeakMap<FrontWindow, { questions: number; readonly before: boolean }>();

/** The window it goes over: one that holds the edits, of several the one the person is in. Else the usual one, else any. */
export function questionOver<T extends { isDestroyed(): boolean }>(all: readonly T[], idOf: (win: T) => number, holding: readonly number[], usual: T | null): T | null {
    const there = all.filter((w) => !w.isDestroyed()), theirs = there.filter((w) => holding.includes(idOf(w)));
    return (usual !== null && theirs.includes(usual) ? usual : theirs[0]) ?? usual ?? there[0] ?? null;
}

/**
 * ASKED IN FRONT OF OTHER PROGRAMS (Tynn #1360): a question that goes by itself after some seconds, about edits that go with it. Whoever
 * started the update may have the launcher's window in front, and Windows does not let a program behind it come forward: the question was
 * hidden the whole time. Its window is on top while it is asked, and until the last one is gone when a second question takes its place. The keyboard stays where it is, so that no key meant for something else
 * answers it (core/window-activation.ts).
 */
export async function inFront<T>(win: FrontWindow, ask: () => Promise<T>): Promise<T> {
    const out = asking.get(win) ?? { questions: 0, before: win.isAlwaysOnTop() };
    asking.set(win, out); out.questions += 1;
    if (win.isMinimized() || !win.isVisible()) win.showInactive();
    win.setAlwaysOnTop(true);
    try { return await ask(); } finally {
        out.questions -= 1;
        if (out.questions === 0) { asking.delete(win); if (!win.isDestroyed()) win.setAlwaysOnTop(out.before); }
    }
}
