import { contextBridge, ipcRenderer } from 'electron';

/**
 * THE GENIE BROWSER WINDOW'S PRELOAD — for the CHROME only (the sites' own pages get no preload and no bridge). It exposes
 * `genieBrowser`: the snapshot (asked on load, pushed on every change), the page box's bounds, and the chrome's calls —
 * and nothing else of Genie. Main knows which window a call came from by its sender.
 */
contextBridge.exposeInMainWorld('genieBrowser', {
    state: () => ipcRenderer.invoke('browser-window:state'),
    navigate: (address: string) => ipcRenderer.invoke('browser-window:navigate', address),
    open: (address: string) => ipcRenderer.invoke('browser-window:open', address),
    showSite: (address: string) => ipcRenderer.invoke('browser-window:show-site', address),
    newTab: () => ipcRenderer.invoke('browser-window:new-tab'),
    newWindow: () => ipcRenderer.invoke('browser-window:new-window'),
    activate: (id: string) => ipcRenderer.invoke('browser-window:activate', id),
    close: (id: string) => ipcRenderer.invoke('browser-window:close', id),
    back: () => ipcRenderer.invoke('browser-window:back'),
    forward: () => ipcRenderer.invoke('browser-window:forward'),
    reload: () => ipcRenderer.invoke('browser-window:reload'),
    setPreset: (id: string) => ipcRenderer.invoke('browser-window:preset', id),
    // The workstation picker (Tynn #1078).
    chooseMachine: (key: string) => ipcRenderer.invoke('browser-window:choose-machine', key),
    // The question about unsaved text: close those pages, or keep them.
    answer: (id: number, close: boolean) => ipcRenderer.invoke('browser-window:answer', id, close),
    // The sites row's "»" (Tynn #900): main pops a native menu over the page and answers the host picked, or null.
    sitesMenu: (hosts: readonly string[], at: { x: number; y: number }) => ipcRenderer.invoke('browser-window:sites-menu', hosts, at),
    popBack: () => ipcRenderer.invoke('browser-window:pop-back'),
    // Tynn #1103: the site in the person's normal browser, after genie-host's setup when one is due.
    openInYourBrowser: (host: string) => ipcRenderer.invoke('browser-window:open-in-your-browser', host),
    restart: () => ipcRenderer.invoke('browser-window:restart'),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.invoke('browser-window:bounds', bounds),
    // The native buttons sit over the title row on Windows and Linux; macOS draws its own traffic lights.
    overlay: process.platform !== 'darwin',
    setOverlayColors: (color: string, symbolColor: string) => ipcRenderer.invoke('browser-window:overlay-colors', color, symbolColor),
    onState: (listener: (snapshot: unknown) => void) => {
        const handler = (_e: unknown, snapshot: unknown) => listener(snapshot);
        ipcRenderer.on('browser-window:state', handler);
        return () => { ipcRenderer.removeListener('browser-window:state', handler); };
    },
});
