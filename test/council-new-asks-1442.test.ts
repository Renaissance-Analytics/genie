import { afterEach, describe, expect, it } from 'vitest';
import { councilActionOf } from '../src/core/council-page.js';
import { SHARED, caller, councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';

/* WHO MUST VOTE IN A NEW COUNCIL (Tynn #1442) follows what it looks after: a package its members share, or its subjects as before. */
afterEach(endCouncilRigs);

const NEW = { name: 'Kit', domain: 'the kit', subjects: ['buttons'], project: 'ui', kind: 'change', members: ['agent-a', 'agent-b', 'agent-c'], preset: 'consent', start: 'all_members' };
const suggest = (more: object = {}) => ({ kind: 'suggest-asks', members: NEW.members, subjects: NEW.subjects, ...more });
async function rig() {
    const r = await councilPageRig({ empty: true });
    r.world.files = SHARED;
    const make = async (more: object = {}) => { expect(await r.act({ kind: 'create', council: { ...NEW, ...more } })).toMatchObject({ ok: true }); const c = r.store().councils()[0]!; return { council: c, workflow: r.store().workflow(c.id, 'ui', 'change')! }; };
    const propose = (council: string, more: object = {}) => r.councils.forAgents.propose({ agent: 'agent-a', workspaceId: 'ws-a' }, council, { project: 'ui', kind: 'change', title: 'x', summary: 'x', approach: 'y', subjects: ['errors'], pros: [], cons: [], evidence: [], links: [], kind_data: {}, ...more } as never);
    return { ...r, make, propose };
}

describe('a council that looks after a convention', () => {
    it('ASKS BY SUBJECT, and a proposal there names neither a package nor the whole kit', async () => {
        const r = await rig(), { council, workflow } = await r.make({ subjects: ['errors', 'naming'] });
        expect(workflow.asks).toBe('subject');
        const { ref } = await r.propose(council.id);
        expect(r.store().putTo(council.id, ref).must_vote).toEqual(NEW.members);
    });
    it('also where the files of nobody can be read', async () => {
        const r = await rig();
        r.world.files = new Map();
        expect((await r.make()).workflow.asks).toBe('subject');
    });
});

describe('a council that looks after a package', () => {
    it('ASKS WHO USES IT, and a proposal there names one', async () => {
        const r = await rig(), { council, workflow } = await r.make({ subjects: ['buttons', 'errors'] });
        expect(workflow.asks).toBe('users');
        await expect(r.propose(council.id)).rejects.toThrow(/name them in `packages`/);
        const { ref } = await r.propose(council.id, { touches: { packages: ['@kit/button'] } });
        expect(r.store().putTo(council.id, ref).must_vote).toEqual(['agent-a', 'agent-b', 'agent-c']);
        expect(r.store().askedFor(council.id, ref)!.seats[2]!.because).toMatchObject([{ kind: 'unread' }]);
    });
});

describe('the person', () => {
    it('is shown which it is and why before the council is made', async () => {
        const r = await rig();
        expect(await r.act(suggest())).toEqual({ ok: true, asks: 'users', said: 'Its members share @kit/button, which its proposals touch.' });
        expect(await r.act(suggest({ subjects: ['errors'] }))).toMatchObject({ ok: true, asks: 'subject' });
        expect(r.councils.existing()).toBeNull();
    });
    it.each(['users', 'subject', 'everyone'] as const)('chooses %s, and that is what it is', async (asks) => {
        expect((await (await rig()).make({ asks })).workflow.asks).toBe(asks);
    });
    it('NOBODY ELSE has the files read for it', async () => {
        const r = await rig();
        expect(await r.act(suggest(), caller({ readonly: true }))).toMatchObject({ ok: false });
        expect(r.world.read).toBe(0);
    });
});

it.each([['another word', { asks: 'nobody' }], ['a number', { asks: 1 }]])('%s is no way to ask, and nothing is made', (_what, more) => {
    expect(councilActionOf({ kind: 'create', council: { ...NEW, ...more } })).toBeNull();
    expect(councilActionOf({ kind: 'create', council: NEW })).not.toBeNull();
});
it('asked about too many, or about nothing: no question', () => {
    expect(councilActionOf(suggest())).toEqual(suggest());
    expect(councilActionOf(suggest({ members: 'agent-a' }))).toBeNull();
    expect(councilActionOf(suggest({ subjects: Array.from({ length: 201 }, (_, i) => `s${i}`) }))).toBeNull();
});
