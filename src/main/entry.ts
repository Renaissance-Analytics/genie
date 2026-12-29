import './process-start.js';
import { app } from 'electron';
import { entryFor } from '../core/entry-mode.js';
import { openedPastTheLauncher } from '../core/launcher-link.js';
import { asksToQuit, moreThanAnAddress } from '../core/quit-flag.js';
import { appUserModelIdFor } from './app-identity.js';

/**
 * THE APP'S ENTRY (package.json `main`). It decides which Genie this launch is BEFORE anything else loads: ESM runs every
 * static import before the first statement, so a `--doctor` check at the top of main.ts would already have loaded the
 * store, the registry and the rest. Each side is imported lazily, so doctor mode never loads Genie's config or database
 * modules and Genie never loads doctor mode.
 */
// Before any window exists, on either side: the installed shortcut's AppUserModelID (main/app-identity.ts), so the
// taskbar groups Genie's windows with the app the person installed and shows its icon.
const appUserModelId = appUserModelIdFor(process.platform, app.isPackaged);
if (appUserModelId !== null) app.setAppUserModelId(appUserModelId);

const entry = entryFor(process.argv);
if (entry === 'doctor') {
    void import('./doctor.js').then((m) => m.runDoctor());
} else if (entry === 'browser') {
    void import('./browser-process.js');
} else if (entry === 'updater') {
    void import('./updater-process.js');
} else if (entry === 'main' && openedPastTheLauncher(process.execPath, process.env) && moreThanAnAddress(process.argv)) {
    // As the launcher's program above the builds does, a window open or not.
    console.log('[genie] an address came with something beside it; nothing was opened');
    app.exit(0);
} else if (entry === 'main' && !asksToQuit(process.argv) && openedPastTheLauncher(process.execPath, process.env)) {
    // Started from the Start menu, a link or a notice, with no launcher behind it: the launcher opens Genie (Tynn #1456).
    void import('./through-launcher-process.js');
} else {
    void import('./main.js');
}
