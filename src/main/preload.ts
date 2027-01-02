import type { FilesWaiting } from '../core/unsaved-files.js';
import type { ShelfAnswer, ShelfTaken, UnsavedPlace } from '../core/unsaved-shelf.js';
import type { SecurityAbout } from '../core/security-notices.js';
import { contextBridge, ipcRenderer } from 'electron';
import { WORKBOOK_PORT, type WorkbookReadEnd } from '../core/workbook-read.js';
import { LOCAL_FRAME_CHANNELS, type LocalFramePort } from '../core/local-frame.js';
import { FEATURE_CHANNELS, type PreloadBridge } from '../renderer/bridge.js';
import type { FeatureData } from '../renderer/features.js';
import type { WorkspacePulse } from '../core/view-requests.js';
import { browserStallEnv, watchRendererStalls } from './renderer-stalls.js';

/**
 * THE PRELOAD — native window capabilities; protocol frames use the separate port below.
 *
 * No `ipcRenderer`, no `require`, no `process`, no
 * filesystem. The renderer
 * receives exactly `GenieBridge` and can reach nothing else, which matters because a renderer
 * displays agent-authored text: a prompt injection that reaches `window.genie` can list
 * agents, and one that reaches Node can do anything.
 *
 * ## Nothing is normalised on the way through
 *
 * Values cross as-is. **No `?? 0`, no `|| []`, no "sensible default" anywhere in this
 * file** — every `null` in it means *Genie cannot see this*, the surfaces render that as
 * nothing, and one helpful coalesce here would turn "we have not looked" into "we looked and
 * it was none" for every row at once, with nothing downstream able to tell.
 */

const bridge: PreloadBridge = {
    // The host asks the window to go somewhere (the tray's Settings…). The renderer owns the route; this only carries the request.
    onNavigate: (onRoute) => {
        const listener = (_event: unknown, route: string): void => onRoute(route);
        ipcRenderer.on('genie:navigate', listener);
        return () => ipcRenderer.removeListener('genie:navigate', listener);
    },
    // This window was asked for again, on a page it may have left (Tynn #1312).
    onShowPage: (onRoute) => {
        const listener = (_event: unknown, route: string): void => onRoute(route);
        ipcRenderer.on('genie:show-page', listener);
        return () => ipcRenderer.removeListener('genie:show-page', listener);
    },
    // An agent acted in a workspace (genie#1265): the window marks it and never moves (core/view-requests.ts).
    onWorkspacePulse: (onPulse) => {
        const listener = (_event: unknown, pulse: WorkspacePulse): void => onPulse(pulse);
        ipcRenderer.on('genie:workspace-pulse', listener);
        return () => ipcRenderer.removeListener('genie:workspace-pulse', listener);
    },
    onAction: (onAction) => {
        const listener = (_event: unknown, action: { agentId: string | null; kind: string; to?: string; id?: string; ids?: readonly string[]; workspaceId?: string; terminalId?: string; agentName?: string; sound?: string; title?: string; body?: string; outcome?: unknown; retry?: unknown; about?: unknown; alerts?: readonly SecurityAbout[]; from?: string; station?: string }): void => onAction(action);
        ipcRenderer.on('genie:action', listener);
        return () => ipcRenderer.removeListener('genie:action', listener);
    },



    workspaces: {
    },

    /**
     * TERMINALS — keyed by workspace, never by agent. Output and exits are PUSHED on two
     * channels carrying the terminal id, so one listener per window serves every terminal;
     * the renderer's reducer keeps what belongs to its workspace.
     */

    popOutTerminals: (workspaceId) => ipcRenderer.invoke('genie:terminals-popout', workspaceId) as Promise<void>,

    // A known remote host in its own window (Tynn #819).
    remoteWindows: {
        open: (url, name) => ipcRenderer.invoke('genie:remote-open-window', url, name) as Promise<void>,
        // Whose notice was pressed, for the main window's card: asked at the start, and each time one is (Tynn #1817).
        onAskPressed: (listener) => {
            const look = (): void => { void (ipcRenderer.invoke('genie:ask-pressed') as Promise<string | null>).then((id) => { if (id !== null) listener(id); }, () => undefined); };
            ipcRenderer.on('genie:ask-pressed', look);
            look();
            return () => ipcRenderer.removeListener('genie:ask-pressed', look);
        },
        // The person pressed this window's notice on the desktop (Tynn #1817).
        toFront: () => ipcRenderer.invoke('genie:remote-window-front') as Promise<void>,
        waitsNotice: (id, title, body) => ipcRenderer.send('genie:waits-notice', id, title, body),
        waitsNoticeOff: (id) => ipcRenderer.send('genie:waits-notice-off', id),
        onWaitsPressed: (listener) => {
            const heard = (_event: unknown, id: unknown): void => { if (typeof id === 'string') listener(id); };
            ipcRenderer.on('genie:waits-pressed', heard);
            return () => ipcRenderer.removeListener('genie:waits-pressed', heard);
        },
        // Take over from another machine (Tynn #529 part A): this machine's Take Over window on that host's terminal.
        openTakeOver: (url, terminalId, ticket, name, route) => ipcRenderer.invoke('genie:remote-takeover-open', url, terminalId, ticket, name, route) as Promise<{ ok: true } | { ok: false; reason: string }>,
        takeOverTicket: () => ipcRenderer.invoke('genie:takeover-ticket') as Promise<string | null>,
        // Whether THIS window's connection is over for good and it says why: then signing out does not close it (Tynn #1587).
        connectionOver: (over) => { ipcRenderer.send('genie:remote-connection-over', over); },
        // Main asks THIS remote window to reconnect (its connection dropped and the person pressed Open; M0 finding 2).
        onReconnectAsked: (listener) => {
            const handler = () => listener();
            ipcRenderer.on('genie:remote-reconnect', handler);
            return () => { ipcRenderer.removeListener('genie:remote-reconnect', handler); };
        },
    },
    // What is written in a question on the Dashboard and not sent, kept on this device (Tynn #1250).
    questionAnswers: {
        load: () => ipcRenderer.invoke('genie:question-answers') as Promise<never>,
        save: (host, id, draft) => { ipcRenderer.send('genie:question-answer', host, id, draft); },
    },
    // What is typed in a form and not saved, kept on this device (Tynn #1287).
    formDrafts: {
        load: () => ipcRenderer.invoke('genie:form-drafts') as Promise<never>,
        save: (host, key, words) => { ipcRenderer.send('genie:form-draft', host, key, words); },
    },
    // What was sent and its host does not have yet, kept on this device (Tynn #1718).
    unsentMessages: {
        take: (machine) => ipcRenderer.invoke('genie:unsent-take', machine) as Promise<unknown>,
        save: (machine, message) => { ipcRenderer.send('genie:unsent-save', machine, message); },
        drop: (machine, id) => { ipcRenderer.send('genie:unsent-drop', machine, id); },
        putFile: (bytes) => ipcRenderer.invoke('genie:unsent-file-put', bytes) as Promise<string | null>,
        readFile: (kept) => ipcRenderer.invoke('genie:unsent-file-read', kept) as Promise<Uint8Array | null>,
    },
    // What is typed in a file and not saved, kept on this device (Tynn #1360).
    unsavedFiles: {
        take: (at, panel, which) => ipcRenderer.sendSync('genie:unsaved-files-take', at, panel, which) as ShelfTaken,
        leave: (at, panel, files) => { ipcRenderer.sendSync('genie:unsaved-files-leave', at, panel, files); },
        put: (at, panel, files, gone) => ipcRenderer.invoke('genie:unsaved-files-put', at, panel, files, gone) as Promise<ShelfAnswer>,
        unsaved: (machine, workspaceId) => ipcRenderer.invoke('genie:unsaved-files-list', machine, workspaceId) as Promise<readonly string[]>,
        letGo: (machine, workspaceId) => ipcRenderer.invoke('genie:unsaved-files-let-go', machine, workspaceId) as Promise<void>,
        onFree: (listener) => {
            const handler = (_e: unknown, at: UnsavedPlace) => listener(at);
            ipcRenderer.on('genie:unsaved-files-free', handler);
            return () => { ipcRenderer.removeListener('genie:unsaved-files-free', handler); };
        },
    },
    // The connected machine's questions in THIS machine's question window (Tynn #726): reported while driving it; an
    // answer main sends back is put to the host here, and how it went is said to main.
    remoteQuestions: {
        report: (host, items) => { ipcRenderer.send('genie:remote-questions', host, items); },
        onAct: (handler) => {
            const listener = (_event: unknown, request: { id: string; action: unknown }) => {
                void Promise.resolve()
                    .then(() => handler(request.action as never))
                    .catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }))
                    .then((outcome) => { ipcRenderer.send('genie:remote-question-acted', request.id, outcome); });
            };
            ipcRenderer.on('genie:remote-question-act', listener);
            return () => { ipcRenderer.removeListener('genie:remote-question-act', listener); };
        },
    },
    // Live site panels (beta.35 item 36, step 5): main places each panel's page over its box.
    sitePanels: {
        prepare: (host) => ipcRenderer.invoke('site-panel:prepare', host) as Promise<never>,
        openWindow: (host) => ipcRenderer.invoke('site-panel:open-window', host) as Promise<void>,
        restart: () => ipcRenderer.invoke('site-panel:restart') as Promise<void>,
        popOut: (panelKey, host) => ipcRenderer.invoke('site-panel:pop-out', panelKey, host) as Promise<void>,
        popBack: (panelKey) => ipcRenderer.invoke('site-panel:pop-back', panelKey) as Promise<void>,
        popped: () => ipcRenderer.invoke('site-panel:popped') as Promise<never>,
        onPoppedBack: (listener) => {
            const handler = (_event: unknown, panelKey: string) => listener(panelKey);
            ipcRenderer.on('site-panel:popped-back', handler);
            return () => { ipcRenderer.removeListener('site-panel:popped-back', handler); };
        },
    },
    // The Genie browser window (beta.35 item 36): the rail's Browser row opens it.
    browserWindow: { open: (address, hosts, newWindow) => ipcRenderer.invoke('genie:browser-window-open', address, hosts, newWindow) as Promise<never> },
    // This machine's disk, one folder at a time, for every picker (Tynn #835).
    // The Tynn network (Tynn #837): genie-host holds the grant, the proof key and every socket to another machine; a window's
    // channel is its own protocol session's since 2f-2 (Tynn #941, renderer/device-channels.ts). Only a pasted link is here.
    tynnNetwork: {
        openLink: (text) => ipcRenderer.invoke('genie:connect-link', text) as Promise<never>,
        onWindowOpened: (listener) => {
            const handler = () => listener();
            ipcRenderer.on('genie:remote-window-opened', handler);
            return () => { ipcRenderer.removeListener('genie:remote-window-opened', handler); };
        },
    },

    files: {
        openExternal: (workspaceId, path) => ipcRenderer.invoke('genie:files-open-external', workspaceId, path) as Promise<never>,
        reveal: (workspaceId, path) => ipcRenderer.invoke('genie:files-reveal', workspaceId, path) as Promise<never>,
        export: (workspaceId, path) => ipcRenderer.invoke('genie:files-export', workspaceId, path) as Promise<never>,
        windows: {
            popOut: (workspaceId) => ipcRenderer.invoke('genie:files-popout', workspaceId) as Promise<void>,
            bringBack: (workspaceId) => ipcRenderer.invoke('genie:files-bringback', workspaceId) as Promise<void>,
            list: () => ipcRenderer.invoke('genie:files-windows') as Promise<readonly string[]>,
            onChange: (listener) => {
                const handler = (_e: unknown, popped: readonly string[]) => listener(popped);
                ipcRenderer.on('genie:files-windows-changed', handler);
                return () => { ipcRenderer.removeListener('genie:files-windows-changed', handler); };
            },
            unsaved: {
                hold: (workspaceId, paths) => { ipcRenderer.sendSync('genie:files-unsaved-hold', workspaceId, paths); },
                onAsked: (listener) => {
                    const handler = (_e: unknown, workspaceId: string) => listener(workspaceId);
                    ipcRenderer.on('genie:files-unsaved-asked', handler);
                    return () => { ipcRenderer.removeListener('genie:files-unsaved-asked', handler); };
                },
                stay: (workspaceId) => { ipcRenderer.send('genie:files-unsaved-stay', workspaceId); },
                waiting: () => ipcRenderer.invoke('genie:files-unsaved-waiting') as Promise<readonly FilesWaiting[]>,
                onWaiting: (listener) => {
                    const handler = (_e: unknown, waiting: readonly FilesWaiting[]) => listener(waiting);
                    ipcRenderer.on('genie:files-unsaved-waiting-changed', handler);
                    return () => { ipcRenderer.removeListener('genie:files-unsaved-waiting-changed', handler); };
                },
            },
        },
    },
    workbooks: {
        over: (id) => {
            // The page's end of its channel comes as a message: a port crosses to main from here only, not over the bridge.
            const given = (event: MessageEvent<unknown>): void => {
                const port = event.source === window && typeof event.data === 'object' && event.data !== null && Reflect.get(event.data, WORKBOOK_PORT) === id ? event.ports[0] : undefined;
                if (port) ipcRenderer.postMessage('genie:workbook-begin', id, [port]);
            };
            window.addEventListener('message', given);
            return (ipcRenderer.invoke('genie:workbook-over', id) as Promise<WorkbookReadEnd>).finally(() => { window.removeEventListener('message', given); });
        },
        stop: (id, answered) => { ipcRenderer.send('genie:workbook-stop', id, answered); },
    },
    features: {
        setBrowserBounds: (bounds) => ipcRenderer.invoke(FEATURE_CHANNELS.browserBounds, bounds) as Promise<void>,
    },

    // The window's native buttons (Windows / Linux): their space and their colours (the owner: "content covered and
    // not following color theme").
    windowChrome: {
        overlay: process.platform !== 'darwin',
        setOverlayColors: (color: string, symbolColor: string) => ipcRenderer.invoke('genie:window-overlay-colors', color, symbolColor) as Promise<boolean>,
        current: () => ipcRenderer.invoke('genie:window-overlay-colors-current') as Promise<{ color: string; symbolColor: string } | null>,
        number: () => ipcRenderer.invoke('genie:window-number') as Promise<string | null>,
    },
    oneNotice: (at, inFront, since) => ipcRenderer.invoke('genie:one-notice', at, inFront, since) as Promise<boolean>,
    oneAlert: (ask) => ipcRenderer.invoke('genie:one-alert', ask) as Promise<boolean>,
    // This window's own track build (main/main.ts createWindow); null when no launcher started it.
    clientBuild: process.argv.find((a) => a.startsWith('--genie-client-build='))?.slice('--genie-client-build='.length) ?? null,

};

contextBridge.exposeInMainWorld('genie', bridge);
// contextBridge makes this main-supplied value immutable in the page, including when false.
contextBridge.exposeInMainWorld('genieTestMode', process.argv.includes('--genie-page-probe'));
// One string frame pair, separate from the bridge families that have not moved yet. Admission belongs to main.
contextBridge.exposeInMainWorld('genieLocalProtocol', {
    send: (action, connection, text) => {
        if (typeof action !== 'string' || typeof connection !== 'string' || typeof text !== 'string') throw new TypeError('the local protocol port accepts strings only');
        ipcRenderer.send(LOCAL_FRAME_CHANNELS.toHost, action, connection, text);
    },
    onFrame: (listener) => {
        const onFrame = (_event: unknown, action: unknown, connection: unknown, text: unknown): void => {
            if ((action === 'frame' || action === 'closed') && typeof connection === 'string' && typeof text === 'string') listener(action, connection, text);
        };
        ipcRenderer.on(LOCAL_FRAME_CHANNELS.toWindow, onFrame);
        return () => { ipcRenderer.removeListener(LOCAL_FRAME_CHANNELS.toWindow, onFrame); };
    },
} satisfies LocalFramePort);

// THIS WINDOW'S OWN STALLS (beta.53 freezes): a long task, or no frame presented while visible, over 1 s — sent to main's
// stall watchdog for lifecycle.log. Imported by THIS preload only: a module two preloads share becomes a chunk a sandboxed
// preload cannot require (see the clipboard note below).
const stallEnv = browserStallEnv();
if (stallEnv) watchRendererStalls((report) => ipcRenderer.send('genie:renderer-stall', report), stallEnv);

// Every copy button in this window writes through main (main/clipboard-ipc.ts): the page's clipboard can fail silently here.
// The channel is core/clipboard-wire.ts CLIPBOARD_WRITE_CHANNEL, written out: a module two preloads import becomes a shared
// chunk, and a sandboxed preload cannot require it (test/clipboard-main.test.ts holds this copy equal to the constant).
contextBridge.exposeInMainWorld('genieClipboard', {
    write: (text: string, html?: string) => ipcRenderer.invoke('genie:clipboard-write', html === undefined ? { text } : { text, html }) as Promise<boolean>,
});
