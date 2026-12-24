import { describe, expect, it } from 'vitest';
import { activityContext, activityView } from '../src/core/activity.js';
import { activityCueOf } from '../src/core/activity-log.js';
import type { Participant } from '../src/core/inbox.js';
import { mailSignalsOfSend } from '../src/core/mail-actions.js';
import { cueOfAction, groupCues, type CueAction, type NewCue, type SoundCue } from '../src/core/sound-cues.js';
import { ActivityRecorder } from '../src/main/activity-log-host.js';

/**
 * WHOSE AGENT WROTE (Tynn #1268): mail over a share link comes from another PERSON's agent, and the Activity row and the
 * chip say that; mail from the owner's own other workstation is said as it was (Tynn #1111).
 */
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const FROM_PERSON = 'Mail from another person’s agent';
const FROM_STATION = 'Mail from another workstation';
const message = (id: string, person: boolean) => ({
    id, from: 'peer:guest-0a:scout@lab' as Participant, to: 'agent_r' as Participant, text: 'the build is green', sentAt: '2026-12-20T11:59:00.000Z',
    origin: { station: 'guest-0a', stationName: 'wren', id: `there_${id}`, ...(person ? { person: true as const } : {}) },
});
const rhea = { id: 'agent_r', name: 'rhea', workspaceId: 'ws_docs' };
/** What genie-host keeps for each message, as its file gives it back. */
function kept(...messages: ReturnType<typeof message>[]): SoundCue[] {
    const added: NewCue[] = [];
    let n = 0;
    const recorder = new ActivityRecorder({ store: { add: (c) => { added.push(c); return true; } }, settings: () => ({}), agent: (id) => (id === rhea.id ? rhea : undefined), now: () => NOW, id: () => `id${++n}`, later: (run) => run() });
    // The signal crosses from genie-host as plain data.
    for (const m of messages) for (const mail of mailSignalsOfSend(m.to, m)) recorder.engineCallback({ name: 'toolSignal', signal: JSON.parse(JSON.stringify({ kind: 'mail', mail })) });
    return added.map((c) => ({ ...activityCueOf(JSON.parse(JSON.stringify(c)))!, seen: false }));
}
const names = { agents: { agent_r: 'rhea' }, workspaces: { ws_docs: 'Docs' } };
const rows = (cues: readonly SoundCue[]) => activityView(cues, { kind: 'all', workspace: 'all' }, { now: NOW, names }).items.flatMap((i) => (i.type === 'event' ? [i] : []));

describe('mail from another person’s agent', () => {
    it('its Activity row says so, on the agent it came to, naming the sender', () => {
        const [row, ...more] = rows(kept(message('msg_1', true)));
        expect(more).toEqual([]);
        expect(row).toMatchObject({ kind: 'outsidemail', subject: 'rhea', event: FROM_PERSON });
        expect(activityContext(row!.newest).text).toBe('From scout@lab@wren');
    });

    it('the owner’s own other workstation is said as before', () => {
        expect(rows(kept(message('msg_1', false))).map((r) => r.event)).toEqual([FROM_STATION]);
    });

    it('the two are never one row or one chip, even from a sender of the same name', () => {
        const cues = kept(message('msg_1', true), message('msg_2', false));
        expect(rows(cues).map((r) => r.event).sort()).toEqual([FROM_PERSON, FROM_STATION]);
        expect(groupCues(cues, names).map((g) => [g.event, g.count]).sort()).toEqual([[FROM_PERSON, 1], [FROM_STATION, 1]]);
    });

    it('a window’s own chip says it from the action it was sent', () => {
        const action = JSON.parse(JSON.stringify(mailSignalsOfSend('agent_r', message('msg_1', true)).find((s) => s.kind === 'outsidemail'))) as CueAction;
        const cue = cueOfAction(action, [rhea], NOW, 'x')!;
        expect(groupCues([{ ...cue, seen: false }], names).map((g) => g.event)).toEqual([FROM_PERSON]);
    });

    it('only that mail carries it: another kind of row, or any other word, says nothing of a person', () => {
        const row = { id: 'a', workspaceId: null, agentId: null, who: null, detail: 'd', at: NOW };
        expect(activityCueOf({ ...row, kind: 'outsidemail', person: true })).toHaveProperty('person', true);
        expect(activityCueOf({ ...row, kind: 'outsidemail', person: 'yes' })).not.toHaveProperty('person');
        expect(activityCueOf({ ...row, kind: 'replied', person: true })).not.toHaveProperty('person');
    });
});
