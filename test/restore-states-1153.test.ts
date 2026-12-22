import { describe, expect, it } from 'vitest';
import { hostActivityOf } from '../src/core/host-activity.js';
import { RestoreStates } from '../src/core/restore-states.js';

/*
 * WHERE EACH AGENT THE LAST HOST STOPPED IS NOW (Tynn #1153, issue #840): what the launcher's "Back on the version that worked"
 * screen says of it. The launcher ticked them all as back without asking; the host knows.
 */
const rig = (safe = false) => {
    const running = new Set<string>();
    const states = new RestoreStates({ running: (id) => running.has(id), name: (id) => `name-${id}`, safeMode: () => safe });
    states.expect(['a', 'b', 'a', 'c']);
    return { running, states };
};

describe('RestoreStates', () => {
    it('each recorded agent once: starting until it runs, then back', () => {
        const r = rig();
        expect(r.states.now()).toEqual([{ name: 'name-a', state: 'starting' }, { name: 'name-b', state: 'starting' }, { name: 'name-c', state: 'starting' }]);
        r.running.add('a');
        expect(r.states.now()[0]).toEqual({ name: 'name-a', state: 'back' });
    });
    it('one that could not start, or that stopped after it was back, is not started', () => {
        const r = rig();
        r.states.failed('b');
        r.states.started('c');
        expect(r.states.now().map((a) => a.state)).toEqual(['starting', 'not-started', 'not-started']);
        r.running.add('b'); r.running.add('c');
        expect(r.states.now().map((a) => a.state)).toEqual(['starting', 'back', 'back']);
    });
    it('in safe mode nothing is starting', () => {
        const r = rig(true);
        r.running.add('a');
        expect(r.states.now().map((a) => a.state)).toEqual(['back', 'not-started', 'not-started']);
    });
    it('the host says them in engine.activity', () => {
        const a = hostActivityOf({ running: [], summary: { terminals: [], processes: [], services: [] }, flows: [], kept: [], browserUp: false, needsYou: 0, restored: rig().states.now() });
        expect(a.restored).toHaveLength(3);
    });
});
