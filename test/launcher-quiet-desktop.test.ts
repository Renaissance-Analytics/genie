import { describe, expect, it } from 'vitest';
import { badFramesCause, firstRunPending, notifierState, omarchyShellEnv } from '../scripts/launcher-row-lib.mjs';

/*
 * THE DESKTOP KEPT QUIET WHILE A GENIE WINDOW IS MEASURED (beta.68's gate, item 1215-173036-291009). The launcher-install
 * row's step 7 failed "nothing is drawn over the panel" (2017 of 3264 edge pixels) under Omarchy's four first-run toasts
 * ("Update System", "Set your default agent", "Setup Git", "Learn Keybindings") on its `omarchy-notifications` layer.
 * Measured on the queue's Omarchy 4.5 image (items 1215-181909-d0db32, 1215-182343-522402, 1215-183409-be41d7):
 *   - the notifier is the Omarchy shell (quickshell -p /usr/share/omarchy/shell); the four toasts are up 81 s after boot,
 *     critical, and never time out; org.freedesktop.Notifications.CloseNotification "answers" and removes nothing;
 *   - the shell's own IPC, `omarchy-shell notifications dismissAll` (OMARCHY_PATH set), took the count from 4 to 0;
 *   - Do Not Disturb silences an app's toast but lets Omarchy's own and a bare `notify-send -u critical` through
 *     (Delivery.js bypassesQuiet), so DND alone cannot be the fix: first run is waited out, then everything dismissed;
 *   - its `probe` says how many toasts it draws, which the row reads on every frame it judges.
 * Here: the decisions, without a desktop.
 */
describe('omarchyShellEnv: the environment omarchy-shell needs from a row', () => {
    it('names the Omarchy tree when the row has none and the shell is installed', () => {
        const env = omarchyShellEnv({ PATH: '/usr/bin' }, (p: string) => p === '/usr/share/omarchy/shell/shell.qml', 1000);
        expect(env?.OMARCHY_PATH).toBe('/usr/share/omarchy');
        expect(env?.LANG).toBe('C.UTF-8');
        expect(env?.LC_ALL).toBe('C.UTF-8');
        expect(env?.XDG_RUNTIME_DIR).toBe('/run/user/1000');
        expect(env?.PATH).toBe('/usr/bin');
    });
    it('keeps a tree and a runtime dir the session already gave', () => {
        const env = omarchyShellEnv({ OMARCHY_PATH: '/home/g/omarchy', XDG_RUNTIME_DIR: '/run/user/7' }, () => true, 1000);
        expect(env?.OMARCHY_PATH).toBe('/home/g/omarchy');
        expect(env?.XDG_RUNTIME_DIR).toBe('/run/user/7');
    });
    it('is null where there is no Omarchy shell (another desktop: its own daemon is asked instead)', () => {
        expect(omarchyShellEnv({}, () => false, 1000)).toBeNull();
    });
});

describe('notifierState: the shell\'s `notifications probe` read', () => {
    it('reads the toasts it draws and whether Do Not Disturb is on', () => {
        expect(notifierState('{"toasts":4,"doNotDisturb":false,"expanded":false}\n')).toEqual({ toasts: 4, dnd: false });
        expect(notifierState('{"toasts":0,"doNotDisturb":true}')).toEqual({ toasts: 0, dnd: true });
    });
    it('is null for anything that is not its answer (no shell, an error line), never a made-up 0', () => {
        expect(notifierState('')).toBeNull();
        expect(notifierState('OMARCHY_PATH is not set')).toBeNull();
        expect(notifierState('{"doNotDisturb":true}')).toBeNull();
    });
});

describe('firstRunPending: Omarchy\'s first run still sending its toasts', () => {
    it('is true while the first-run provisioning or its detached network step runs', () => {
        expect(firstRunPending([['/bin/bash', '/usr/share/omarchy/bin/omarchy-provision-first-run']])).toBe(true);
        expect(firstRunPending([['bash', '/usr/share/omarchy/install/user/first-run/wifi.sh']])).toBe(true);
    });
    it('is false when neither runs', () => {
        expect(firstRunPending([['quickshell', '-n', '-p', '/usr/share/omarchy/shell'], ['/usr/bin/fcitx5', '--replace'], []])).toBe(false);
    });
});

describe('badFramesCause: who spoiled a watched window\'s frames', () => {
    const n = 3264;
    const ok = { off: 0, n, toasts: 0 };
    it('no bad frame: nothing to say, nothing to watch again', () => {
        expect(badFramesCause([ok, ok], n * 0.03)).toEqual({ bad: 0, underToasts: 0, withoutToasts: 0, rewatch: false });
    });
    it('every bad frame drawn while the desktop showed toasts: the OS notifier, watched again once it is dismissed', () => {
        const r = badFramesCause([{ off: 2017, n, toasts: 4 }, { off: 2017, n, toasts: 4 }, ok], n * 0.03);
        expect(r).toEqual({ bad: 2, underToasts: 2, withoutToasts: 0, rewatch: true });
    });
    it('a bad frame with no toast up is Genie\'s own: it fails now, never watched again', () => {
        const r = badFramesCause([{ off: 2017, n, toasts: 4 }, { off: 900, n, toasts: 0 }], n * 0.03);
        expect(r).toEqual({ bad: 2, underToasts: 1, withoutToasts: 1, rewatch: false });
    });
    it('a frame whose toast count could not be read counts as Genie\'s (not excused)', () => {
        const r = badFramesCause([{ off: 2017, n, toasts: null }], n * 0.03);
        expect(r).toEqual({ bad: 1, underToasts: 0, withoutToasts: 1, rewatch: false });
    });
    it('a frame that could not be grabbed is bad and not excused', () => {
        const r = badFramesCause([null, { off: 2017, n, toasts: 4 }], n * 0.03);
        expect(r).toEqual({ bad: 2, underToasts: 1, withoutToasts: 1, rewatch: false });
    });
});
