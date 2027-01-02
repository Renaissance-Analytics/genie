import { CLIPBOARD_WRITE_CHANNEL } from './clipboard-wire.js';
import { LOCAL_FRAME_CHANNELS } from './local-frame.js';

/**
 * THE WINDOW GUARD'S TABLES (Tynn #898 step 2e, story #899). A client is a dumb terminal (the owner's ruling): it reaches
 * the host over the one protocol and keeps only what is the window's own. Every ipcMain registration under src/main
 * (test/ipc-inventory.test.ts) and every use main.ts makes of its engine client (test/split-2e-window-guard.test.ts) is
 * a row here, and each row says what it is:
 *
 *  - `protocol-door`: the frames of the one protocol.
 *  - `browser-process` / `doctor-process`: registered by another process's file (genie-browser-electron.ts, Tynn #585;
 *    doctor mode's doctor.ts), never the window's.
 *  - `window:<capability>`: an operation that is the window's own, on the machine the person sits at. The capabilities
 *    are listed in WINDOW_CAPABILITIES and nothing else is one.
 *  - `move:<step>`: STILL reaches a host feature off the one protocol. The step that moves it is named, and the tests
 *    keep a frozen copy of these rows that only shrinks: a row leaves in the PR that moves it.
 *  - `link` (engine uses only): the engine link's own business, which is the window's liveness, the host's welcome, the
 *    window's launch and quit around an update, and Electron's proxy answers that the host cannot ask for itself.
 */
export const WINDOW_CAPABILITIES = [
    'chrome', // the window's frame: title-bar overlay colours, the question window's drawer
    'clipboard',
    'one-notice', // which of this Genie's windows has the system say what needs the person (Tynn #1768), and plays an alert (Tynn #1841)
    'stall-report', // the renderer says it stalled; the window's own health
    'file-dialog', // a native picker on the person's machine
    'os-shell', // open with the OS app, reveal in the file manager: this machine's shell, like the trash
    'trash', // asked by the host through windowOps (window-tunnel.ts); no IPC channel
    'pop-out', // a window of its own: Files, terminals, a remote host's window, the question window
    'take-over-window',
    'site-panel', // the site panels, webviews in the window by design (one login per site)
    'feature-effect', // what a feature does to this window: its browser pane
    'gapp-window', // a GApp's own BrowserWindow; asked by the host through windowOps
    'unsaved-file', // what is typed in a file and not saved, kept on this device (Tynn #1360)
    'unsent-answer', // what the person has written in a question and not sent, kept on this device (Tynn #1250)
    'unsent-form', // what is typed in a form and not saved, kept on this device the same way (Tynn #1287)
    'unsent-message', // what was sent and is not with its host yet, kept on this device (Tynn #1718)
    'workbook-read', // a workbook read in a process of the window's own, never in the page (Tynn #1660)
    'host-wait', // the windows shown while genie-host does not answer or there is none (the wait, the host directory): they cannot be on the protocol
] as const;
export type WindowCapability = (typeof WINDOW_CAPABILITIES)[number];

/** The steps of Tynn #898 that still move something onto the one protocol: 2b #896, 2c #897, 2f (#912, #941; done), 2g #913. */
export const MOVE_STEPS = ['2b', '2c', '2f', '2g'] as const;
export type MoveStep = (typeof MOVE_STEPS)[number];

export type IpcDestination = 'protocol-door' | 'browser-process' | 'doctor-process' | `window:${WindowCapability}` | `move:${MoveStep}`;
export type IpcInventoryEntry = readonly [channel: string, destination: IpcDestination];

export const IPC_INVENTORY: readonly IpcInventoryEntry[] = [
    // The only retained protocol input: frames, never a handler per method. The reply channel has no ipcMain registration.
    [LOCAL_FRAME_CHANNELS.toHost, 'protocol-door'],
    [CLIPBOARD_WRITE_CHANNEL, 'window:clipboard'],

    ['doctor:facts', 'doctor-process'],
    ['doctor:connect', 'doctor-process'],
    ['doctor:detail', 'doctor-process'],
    ['doctor:prompt', 'doctor-process'],
    ['doctor:start', 'doctor-process'],
    ['doctor:answer-approval', 'doctor-process'],

    ['browser-window:state', 'browser-process'],
    ['browser-window:navigate', 'browser-process'],
    ['browser-window:open', 'browser-process'],
    ['browser-window:show-site', 'browser-process'],
    ['browser-window:new-tab', 'browser-process'],
    ['browser-window:activate', 'browser-process'],
    ['browser-window:close', 'browser-process'],
    ['browser-window:back', 'browser-process'],
    ['browser-window:forward', 'browser-process'],
    ['browser-window:reload', 'browser-process'],
    ['browser-window:preset', 'browser-process'],
    ['browser-window:choose-machine', 'browser-process'],
    ['browser-window:answer', 'browser-process'],
    ['browser-window:new-window', 'browser-process'],
    ['browser-window:sites-menu', 'browser-process'],
    ['browser-window:bounds', 'browser-process'],
    ['browser-window:overlay-colors', 'browser-process'],
    ['browser-window:pop-back', 'browser-process'],
    ['browser-window:open-in-your-browser', 'browser-process'],
    ['browser-window:restart', 'browser-process'],

    ['genie:window-overlay-colors', 'window:chrome'],
    ['genie:window-overlay-colors-current', 'window:chrome'],
    ['genie:window-number', 'window:chrome'],
    ['genie:one-notice', 'window:one-notice'],
    ['genie:one-alert', 'window:one-notice'],
    ['genie:renderer-stall', 'window:stall-report'],
    // Take over from another machine (Tynn #529 part A): this machine's Take Over window, and its ticket read once.
    ['genie:remote-takeover-open', 'window:take-over-window'],
    ['genie:takeover-ticket', 'window:take-over-window'],
    ['genie:files-open-external', 'window:os-shell'],
    ['genie:files-reveal', 'window:os-shell'],
    // The picker is the window's; its copy step moves to the host in P5.
    ['genie:files-export', 'window:file-dialog'],
    ['genie:workbook-over', 'window:workbook-read'],
    ['genie:workbook-begin', 'window:workbook-read'],
    ['genie:workbook-stop', 'window:workbook-read'],
    // This machine's own Genie browser, over the window that asked (Tynn #739). A window driving a Tynn workstation opens
    // that workstation's over its own session since 2f-2 (Tynn #941: deviceLink.openBrowser, genie-host's).
    ['genie:browser-window-open', 'window:feature-effect'],
    ['genie:files-popout', 'window:pop-out'],
    ['genie:terminals-popout', 'window:pop-out'],
    ['genie:remote-open-window', 'window:pop-out'],
    ['genie:remote-window-front', 'window:pop-out'],
    ['genie:ask-pressed', 'window:pop-out'],
    ['genie:waits-notice', 'window:pop-out'],
    ['genie:waits-notice-off', 'window:pop-out'],
    // This window's connection is over for good and it says why: a sign-out does not close it (Tynn #1587).
    ['genie:remote-connection-over', 'window:pop-out'],
    // The connected machine's questions into THIS machine's question window, and how an answer went (Tynn #726).
    ['genie:remote-questions', 'window:pop-out'],
    ['genie:remote-question-acted', 'window:pop-out'],
    ['genie:question-answers', 'window:unsent-answer'],
    ['genie:question-answer', 'window:unsent-answer'],
    ['genie:form-drafts', 'window:unsent-form'],
    ['genie:form-draft', 'window:unsent-form'],
    ['genie:unsent-take', 'window:unsent-message'],
    ['genie:unsent-save', 'window:unsent-message'],
    ['genie:unsent-drop', 'window:unsent-message'],
    ['genie:unsent-file-put', 'window:unsent-message'],
    ['genie:unsent-file-read', 'window:unsent-message'],
    // A pasted share link (Tynn #896, 2b-4): genie-host decides what it is (tynnNetwork.classifyLink); the window opens it,
    // in the person's browser or a workstation's window.
    ['genie:connect-link', 'window:os-shell'],
    // A channel to another machine is the window's own protocol session's since 2f-2 (Tynn #941): deviceLink.*, genie-host's.
    ['genie:files-bringback', 'window:pop-out'],
    ['genie:files-windows', 'window:pop-out'],
    // What is typed in a file and not saved (Tynn #1360): kept here, taken by the next panel that shows it.
    ['genie:unsaved-files-take', 'window:unsaved-file'],
    ['genie:unsaved-files-leave', 'window:unsaved-file'],
    ['genie:unsaved-files-put', 'window:unsaved-file'],
    ['genie:unsaved-files-list', 'window:unsaved-file'],
    ['genie:unsaved-files-let-go', 'window:unsaved-file'],
    // A plugin's document in the files window that is not saved (Tynn #1312).
    ['genie:files-unsaved-hold', 'window:pop-out'],
    ['genie:files-unsaved-stay', 'window:pop-out'],
    ['genie:files-unsaved-waiting', 'window:pop-out'],
    ['genie:features-browser-bounds', 'window:feature-effect'],

    ['host-wait:current', 'window:host-wait'],
    // Re-labelled from move:2f by the coordinator (2026-11-19, Tynn #912): shown only while genie-host does not answer; a
    // dead host cannot serve its own restart; the restart moves to the launcher in split step 6, never to the host. Its
    // handler exists only while the engine link is down (main.ts; split-2f-question-window.test.ts guards it).
    ['host-wait:act', 'window:host-wait'],
    // THE HOST DIRECTORY (Tynn #1058 L4): shown when there is no host to link to, so no host can serve it; its Start goes to
    // the launcher's control wire. Registered only while the directory is open (main.ts openHostDirectory).
    ['host-directory:current', 'window:host-wait'],
    ['host-directory:act', 'window:host-wait'],

    // THE QUESTION WINDOW keeps only its window (Tynn #912, 2f-1): what to show, Later, the queue pick, the draft, Open in
    // Files and the drawer's width. Its answers and Dismiss (features.act) and its files and visuals (questions.*) go to
    // genie-host over its own frame port, like any window's.
    ['question:current', 'window:pop-out'],
    ['question:later', 'window:pop-out'],
    ['question:select', 'window:pop-out'],
    ['question:draft', 'window:pop-out'],
    ['question:done', 'window:pop-out'],
    // ANOTHER MACHINE'S question in this window (Tynn #726): answered, dismissed or its visuals read through the window that
    // drives that machine, which holds THAT host's protocol connection (main/remote-questions.ts), never this host.
    ['question:remote', 'window:pop-out'],
    ['question:open-in-files', 'window:pop-out'],
    ['question:drawer', 'window:chrome'],
    ['question:maximize', 'window:chrome'],

    ['site-panel:prepare', 'window:site-panel'],
    ['site-panel:pop-out', 'window:site-panel'],
    ['site-panel:pop-back', 'window:site-panel'],
    ['site-panel:popped', 'window:site-panel'],
    ['site-panel:restart', 'window:site-panel'],
    ['site-panel:open-window', 'window:site-panel'],
];

/**
 * THE DOORS MAIN TUNNELS OVER ITS ENGINE LINK (Tynn #896, 2b-2b; the coordinator's ruling): each `tunnelDoor(<door>, …)`
 * in main.ts. A door carries protocol connections to genie-host's RemoteHost, which serves them; it is a PROTOCOL DOOR on
 * the link, never a listener (it has no address, and main starts no server: test/split-2e-window-guard.test.ts).
 *  - `localDoor`: the window's IPC door (local-protocol-door.ts), its pages' connections.
 *  - `ownProtocol.door`: main's own protocol client (own-protocol-client.ts), one connection per call: the tray's.
 */
export const WINDOW_PROTOCOL_DOORS: readonly (readonly [door: string, kind: 'protocol-door'])[] = [
    ['localDoor', 'protocol-door'],
    ['ownProtocol.door', 'protocol-door'],
];

export type EngineUseDestination = 'link' | `window:${WindowCapability}` | `move:${MoveStep}`;

/** Every use main.ts makes of its engine client: a member of SessionEngineClient, or `call:<method>` for a raw call. */
export const WINDOW_ENGINE_INVENTORY: readonly (readonly [use: string, destination: EngineUseDestination])[] = [
    ['welcome', 'link'],
    ['heartbeat', 'link'],
    // Electron resolves this machine's proxies; the host is told what it cannot ask for itself.
    ['call:engine.proxyRemember', 'link'],
    // The link's own coming and going: what main says again when genie-host restarts (Tynn #1007 saw it through the alias).
    ['onLink', 'link'],
    // Where genie-host's MCP server listens and which tools it offers, asked once the link is up (Tynn #1007, seen likewise).
    ['mcpStatus', 'link'],
    // The processes child's exec route and its streams (genie#1397): every command this window runs is run in genie-host's
    // `processes` child, its frames in order on this one socket. The link's own (Tynn #1043: the route is live, and stays).
    ['spawnLink', 'link'],
    ['onSpawnFrame', 'link'],
    // The window announces itself and its launch line, and quits when the host installs an update.
    ['updates', 'link'],
    // The window's browser pane and its site panels.
    ['browserCall', 'window:feature-effect'],
    ['onBrowserEvent', 'window:feature-effect'],
    ['gappSessions', 'window:gapp-window'],
    // The question window and the tray read genie-host's Deck (deck.watch, Tynn #941 2f-2): main keeps no Take Over liveness.
    // The tray, its Restart/Shut-down list and the quit read genie-host's summary (summary.watch, Tynn #953 2g-2); genie-host
    // ends its own terminals at shutdown, and main's tool server keeps no host-native deps: no terminals or book replica.
    // A window's channels to another machine are its own session's (Tynn #941, 2f-2): main holds no device link.
    // 2g (#913): what the window still reads over genie-host's replicas.
    // appInbox, tynnPage and workstation left in 2g-1 (#952): main held them and nothing read them.
    // github, keyring, relayHost and tynn left in 2g-3b (#959): the accounts, the keyring card and the registration are
    // genie-host's; main unseals an older Genie's secrets once and hands them over (keychain.adoptLegacy, legacy-unsealer.ts).
    // remoteAccess left in 2g-4a (#997): main's notifications read genie-host's remote.watch, and Settings its features.
    // catalog and plugins left in 2g-3c (#961): compose read nothing from them in the window (the feature machine that
    // reads them runs in genie-host), and the engine link's replicas of them went with the accounts'.
    // flows, hosting, stores and supervisor left in 2g-4d E (#955): the window composes nothing (no composeWindowServices),
    // so it reads none of the engine link's replicas of them; genie-host's own run, and the tabs read them over the protocol.
    // Seen in 2g-4e (#1007) once the scanner followed main's `engineLink` alias; each is a task on 2g-4d (#955):
    // (pushWindowView and v1Import left in 2g-4d B, #1044: window.view over the protocol, and genie-host imports Genie 1 itself.)
    // runHostTool (#1471) and the Files watch (onFilesEvent, filesWatch, filesUnwatch: #1472) left in 2g-4d-A (#1043): nothing
    // in the window read them, and their engine routes went with them. spawnLink and onSpawnFrame (#1468) are `link`, above.
    // IssueWatch and the Tynn board, issues and features watches left in #934 task #1474 (Tynn #1007 saw them through main's
    // `engineClient` alias): the nine watch uses were read by nothing in the window (the Tynn tab's `tynn.watch` is
    // genie-host's own, host-local-watches.ts), `checkIssues` is genie-host's own tool on its own IssueWatch, and a batch's
    // sound is a tool signal (core/issue-watch-signal.ts). NOTHING IS LEFT TO MOVE: no row here is `move:<step>`.
];
