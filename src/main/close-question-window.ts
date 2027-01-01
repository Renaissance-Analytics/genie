import { BrowserWindow, screen } from 'electron';
import { genieWindowIcon } from './app-identity.js';
import { onceShowable } from '../core/window-activation.js';

/**
 * THE QUESTION WITH A LIMIT, IN A WINDOW OF ITS OWN (Tynn #1360). It comes while the person may be typing somewhere else, and some
 * desktops give every new window the keyboard. The system's own message box always has a button that Enter and space press, so a word
 * that was being typed would answer it. Here no button has the keyboard: it is on the panel, which a screen reader reads, and Tab goes
 * to the first button. Until then no key answers, Esc included.
 *
 * Its page has no script and needs nothing of Genie's: a data URL with a form for each button, which main takes as the answer. A page
 * that does not come leaves the question to its limit. Its seconds run down in the style sheet, and a screen reader hears them once.
 */
const WIDTH = 480, HEIGHT = 220;
const ANSWER = 'genie-close:';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface CloseQuestionOptions { readonly title?: string; readonly message: string; readonly detail?: string; readonly buttons?: readonly string[]; readonly cancelId?: number; readonly signal?: AbortSignal; /** It goes by itself after so many seconds. */ readonly closesIn?: number | undefined }

export function closeQuestionPage(o: CloseQuestionOptions): string {
    const buttons = (o.buttons ?? []).map((words, at) => `<form action="${ANSWER}${at}"><button${at === 0 ? ' class="first"' : ''}>${escapeHtml(words)}</button></form>`).join('');
    const s = o.closesIn;
    const closes = s === undefined ? '' : ` Without an answer Genie closes in <span class="left" aria-hidden="true"></span><span class="heard">${s}</span> s.`;
    const runsDown = s === undefined ? '' : `@property --left{syntax:"<integer>";inherits:false;initial-value:${s}}@keyframes left{from{--left:${s}}to{--left:0}}
.left{font-variant-numeric:tabular-nums}.left::after{counter-reset:left var(--left);content:counter(left);animation:left ${s}s steps(${s},end) forwards}
.heard{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(o.title ?? 'Genie')}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
:root{color-scheme:light dark}html,body{margin:0;height:100%}
main{box-sizing:border-box;height:100%;padding:20px;display:flex;flex-direction:column;outline:none;background:#fff;color:#18181b;font:14px/1.5 system-ui,sans-serif}
.words{flex:1;overflow:auto;overflow-wrap:anywhere}p{margin:0 0 8px}#detail{color:#52525b}
.buttons{display:flex;justify-content:flex-end;gap:8px;padding-top:16px}form{margin:0}
button{font:inherit;padding:7px 14px;border-radius:6px;border:1px solid #d4d4d8;background:#fff;color:inherit;cursor:pointer}button:hover{background:#f4f4f5}
button.first{background:#18181b;border-color:#18181b;color:#fff}button.first:hover{background:#3f3f46}
button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
@media (prefers-color-scheme:dark){main{background:#18181b;color:#f4f4f5}#detail{color:#a1a1aa}button{background:#27272a;border-color:#3f3f46}button:hover{background:#3f3f46}
button.first{background:#f4f4f5;border-color:#f4f4f5;color:#18181b}button.first:hover{background:#d4d4d8}button:focus-visible{outline-color:#60a5fa}}
${runsDown}</style></head><body><main role="alertdialog" aria-labelledby="message" aria-describedby="detail" tabindex="-1" autofocus>
<div class="words"><p id="message">${escapeHtml(o.message)}</p><p id="detail">${`${escapeHtml(o.detail ?? '')}${closes}`.trim()}</p></div><div class="buttons">${buttons}</div></main></body></html>`;
}

/** The number of the button, or `cancelId` once it is put away, as `dialog.showMessageBox` says it. */
export function askInWindow(here: string, over: BrowserWindow | null, o: CloseQuestionOptions): Promise<{ readonly response: number }> {
    return new Promise((resolve) => {
        const area = over ? screen.getDisplayMatching(over.getBounds()).workArea : screen.getPrimaryDisplay().workArea;
        const on = over?.getBounds() ?? area;
        const inside = (at: number, from: number, room: number) => Math.round(Math.max(from, Math.min(at, from + room)));
        const win = new BrowserWindow({
            ...genieWindowIcon(here),
            width: WIDTH, height: HEIGHT, useContentSize: true, show: false, title: o.title ?? 'Genie', autoHideMenuBar: true,
            x: inside(on.x + (on.width - WIDTH) / 2, area.x, area.width - WIDTH), y: inside(on.y + (on.height - HEIGHT) / 2, area.y, area.height - HEIGHT),
            resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, ...(over ? { parent: over } : {}),
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        });
        // Its shortcuts would close it or load it again.
        win.setMenu(null);
        const put = o.cancelId ?? -1;
        const answer = (response: number): void => { resolve({ response }); if (!win.isDestroyed()) win.destroy(); };
        win.once('closed', () => { answer(put); });
        o.signal?.addEventListener('abort', () => { answer(put); }, { once: true });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event, url) => {
            event.preventDefault();
            const button = url.startsWith(ANSWER) ? Number.parseInt(url.slice(ANSWER.length), 10) : NaN;
            if (button >= 0 && button < (o.buttons?.length ?? 0)) answer(button);
        });
        // Esc is a key like any other until the person went to the buttons.
        let reached = false;
        win.webContents.on('before-input-event', (_event, input) => {
            if (input.type !== 'keyDown') return;
            if (input.key === 'Tab') reached = true;
            else if (input.key === 'Escape' && reached) answer(put);
        });
        onceShowable(win, process.platform, () => { if (!win.isDestroyed()) win.showInactive(); });
        win.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(closeQuestionPage(o))}`).catch((error: unknown) => { console.error(`[close-question] ${String(error)}`); });
    });
}
