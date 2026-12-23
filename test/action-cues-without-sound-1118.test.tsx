// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alertSound, type AlertKind } from '../src/core/alerts.js';
import { SECURITY_NOBODY_MS, SecurityNoticeBook } from '../src/core/security-notices.js';
import { addCue, cueWanted, NO_CUES, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { ActivityRecorder } from '../src/main/activity-log-host.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';

vi.mock('../src/renderer/alert-sound.js', () => ({ playAlertSound: vi.fn() }));

/*
 * WHAT WAITS ON THE PERSON IS NEVER HIDDEN BY ITS SOUND SETTING (Tynn #1118, the coordinator 2026-12-17). A new security
 * alert's sound is None by default, and the window kept a chip only for a kind set to a sound: with default settings a
 * REAL security alert left no chip behind — the owner's complaint ("anything I need to act on should never be buried").
 * A security alert, and every event that waits on the person (an agent asking, an approval, a broken agent, a rate-limit
 * pause, Genie needing him), keeps its chip and its toast whatever the sound is. The sound decides only whether it plays.
 * What merely tells (a new PR, an agent reading) still follows its sound row (the control).
 */
const NOW = 1_800_000_000_000;
const ABOUT = { ref: 'acme/app#7', title: 'Uncontrolled data used in path expression', repo: 'acme/app', severity: 'high', url: 'https://github.com/acme/app/security/code-scanning/7', deckId: 'genie:security:acme/app:code-scanning:7' };
const WAITS_ON_YOU: readonly AlertKind[] = ['ghsecurity', 'question', 'approval', 'broken', 'limited', 'genieneeds'];

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.mocked(playAlertSound).mockClear(); });

describe('a kind that waits on the person is cued whatever its sound', () => {
    it('with its sound None (by default, or set so), each is still cued; and its sound is still None (nothing plays)', () => {
        for (const kind of WAITS_ON_YOU) {
            const none = { [`sound_${kind}`]: 'off' };
            expect(cueWanted(kind, none), kind).toBe(true);
            expect(cueWanted(kind, {}), `${kind} by default`).toBe(true);
            expect(cueWanted(kind, { notification_sounds: false, do_not_disturb: true }), `${kind} speakers off`).toBe(true);
            expect(alertSound(kind, none), `${kind} plays nothing`).toBeNull();
        }
        expect(alertSound('ghsecurity', {})).toBeNull(); // the default: None
    });

    it('CONTROL: what only tells still follows its sound row', () => {
        expect(cueWanted('ghpr', {})).toBe(false);
        expect(cueWanted('reads', { sound_reads: 'off' })).toBe(false);
        expect(cueWanted('ghpr', { sound_ghpr: 'synth' })).toBe(true);
    });
});

describe('a REAL security alert with DEFAULT settings (sound None): its chip and its toast', () => {
    it('genie-host keeps its row (Tynn #1139: the history is the host\'s), the window plays nothing, and the Dashboard\'s Activity draws the row and the ACTION toast', () => {
        const settings = {};
        const added: NewCue[] = [];
        // genie-host's recorder, with DEFAULT settings: the security alert waits on the person, so it is kept.
        const recorder = new ActivityRecorder({ store: { add: (c) => { added.push(c); return true; } }, settings: () => settings, agent: () => undefined, now: () => NOW, id: () => 'cue-sec', later: (run) => run() });
        recorder.action({ agentId: null, kind: 'ghsecurity', alerts: [ABOUT] });
        expect(added).toHaveLength(1);
        // ...and the window's sound for it, its default: None, so nothing plays.
        playAlertSound(alertSound('ghsecurity', settings), 1);
        expect(vi.mocked(playAlertSound)).toHaveBeenCalledWith(null, 1);

        let cues: SoundCues = NO_CUES;
        for (const c of added) cues = addCue(cues, c);
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        act(() => root!.render(<SoundCuesContext.Provider value={{ cues, osAgentId: null }}><ActivityTab /></SoundCuesContext.Provider>));
        expect(host.querySelector('[data-activity] [data-activity-row][data-cue-kind="ghsecurity"]')).not.toBeNull();

        // No agent was handed it (Tynn #1195), and the minute one may take is over: it asks the person.
        let now = NOW;
        const book = new SecurityNoticeBook({ now: () => now });
        now += SECURITY_NOBODY_MS;
        book.add([{ key: 'acme/app:code-scanning:7', kind: 'code-scanning', number: 7, ref: ABOUT.ref, title: ABOUT.title, repo: ABOUT.repo, severity: 'high', url: ABOUT.url, at: NOW, handled: null, github: null }]);
        const toasts = drawNoticeToasts(book.items(), NOW);
        expect(toasts).toContain(`data-notice-toast="${ABOUT.deckId}"`);
        expect(toasts).toMatch(/data-notice-class="action"/);
    });
});
