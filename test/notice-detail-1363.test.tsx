import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import { hostsApprovalDeckItem } from '../src/core/hosts-approval.js';
import { MainErrorBook } from '../src/core/main-errors.js';
import { notSavedDeckItem } from '../src/core/not-saved.js';
import { reachDeckItems } from '../src/core/site-reach.js';
import { ProtocolTunnels } from '../src/main/protocol-tunnels.js';
import type { UpdaterPort } from '../src/main/updater.js';
import { runUpdaterHelper } from '../src/main/updater-helper.js';
import type { UpdaterEvent } from '../src/main/updates-host.js';
import { DeckOnDashboard, drawNoticeToasts } from './helpers/deck-on-dashboard.js';

/**
 * A NOTICE'S DETAIL IS READ BY A PERSON (Tynn #1363): sentences were drawn in a fixed-width font and cut inside their words
 * ("Open th / e log"), and a failed update's reason began by saying its title again.
 */
const QUIET = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState;
const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const BLOCK = '# Genie\n127.0.0.1 shop.gen\n# Genie end';

const errors = (fill: (book: MainErrorBook) => void): DeckItem => { const book = new MainErrorBook({ now: () => NOW }); fill(book); return book.deckItems()[0]!; };
const survived = () => errors((b) => { b.record('uncaught-exception', new Error('x')); });
const update = () => errors((b) => { b.updateFailed({ at: 42, reason: 'Genie was still running from its install after 30 s.', log: '/l.log', to: '2.0.1', from: '2.0.0' }); });
const copy = () => errors((b) => { b.record('host-copy', new Error('ENOENT: no such file or directory, copyfile a.exe')); });
const hosts = () => hostsApprovalDeckItem({ added: ['shop.gen'], removed: [], manualBlock: BLOCK, at: NOW });

/** What draws the detail of that item, opened: its element's name and its classes. */
const drawn = (item: DeckItem): { tag: string; classes: string[] } => {
    const html = renderToStaticMarkup(<DeckOnDashboard items={[item]} signals={QUIET} answering={null} onAnswer={() => {}} onOpenItem={() => {}} onNavigate={() => {}} now={NOW} initiallyExpanded={[item.id]} />);
    const found = [...html.matchAll(/<([a-z]+)([^>]*data-deck-detail="[^"]*"[^>]*)>/g)];
    expect(found).toHaveLength(1);
    return { tag: found[0]![1]!, classes: (/class="([^"]*)"/.exec(found[0]![2]!)?.[1] ?? '').split(' ') };
};

describe('how a notice’s detail is drawn', () => {
    it('sentences: the normal font, cut between words, and only a word longer than a line inside it', () => {
        for (const item of [survived(), update()]) {
            const { tag, classes } = drawn(item);
            expect(tag).toBe('p');
            expect(classes).not.toContain('font-mono');
            expect(classes).not.toContain('break-all');
            expect(classes).toContain('[overflow-wrap:anywhere]');
            // Its own lines stay lines.
            expect(classes).toContain('whitespace-pre-wrap');
        }
    });

    it('a list of files: a box that scrolls, also with the keyboard, and does not make the notice as long as the list', () => {
        const item = errors((b) => { b.editsLeftOver(Array.from({ length: 60 }, (_, i) => `f${i}.md`)); });
        const { tag, classes } = drawn(item);
        expect(tag).toBe('div');
        expect(classes).toEqual(expect.arrayContaining(['max-h-48', 'overflow-y-auto', 'whitespace-pre-wrap', '[overflow-wrap:anywhere]']));
        const html = renderToStaticMarkup(<DeckOnDashboard items={[item]} signals={QUIET} answering={null} onAnswer={() => {}} onOpenItem={() => {}} onNavigate={() => {}} now={NOW} initiallyExpanded={[item.id]} />);
        expect(/<div[^>]*data-deck-detail="[^"]*"[^>]*>/.exec(html)?.[0]).toMatch(/(?=.*tabindex="0")(?=.*role="region")(?=.*aria-label="The files")/i);
    });

    it('technical output: the fixed-width font, as it was written, and no word cut that fits a line', () => {
        for (const item of [copy(), hosts()]) {
            const { tag, classes } = drawn(item);
            expect(tag).toBe('pre');
            expect(classes).toContain('font-mono');
            expect(classes).toContain('whitespace-pre-wrap');
            expect(classes).not.toContain('break-all');
            expect(classes).toContain('[overflow-wrap:anywhere]');
        }
    });
});

describe('the folded title', () => {
    /** The classes of the title's button, and of the words in it. */
    const title = (html: string): { button: string[]; label: string[] } => {
        const found = /<button([^>]*data-deck-preview="[^"]*"[^>]*)><span([^>]*)>/.exec(html);
        expect(found).not.toBeNull();
        const classes = (attributes: string) => (/class="([^"]*)"/.exec(attributes)?.[1] ?? '').split(' ');
        return { button: classes(found![1]!), label: classes(found![2]!) };
    };

    it('in the pop-up: two lines at most, never cut at the edge', () => {
        // Plain words, no button (Tynn #1435): "Show all" beside it opens it.
        const found = [...drawNoticeToasts([update()], NOW).matchAll(/<([a-z]+)[^>]*data-deck-preview="[^"]*"[^>]*>/g)];
        expect(found.map((m) => m[1])).toEqual(['span']);
        const classes = (/class="([^"]*)"/.exec(found[0]![0])?.[1] ?? '').split(' ');
        expect(classes).not.toContain('truncate');
        expect(classes).toContain('line-clamp-2');
        expect(classes).toContain('[overflow-wrap:anywhere]');
    });

    it('CONTROL: on the Deck it stays one line', () => {
        // An agent's to-do is the Deck's alone; Genie's own notices are pop-ups.
        const todo: DeckItem = { ...update(), id: 'li_1', source: 'user-list', agentId: 'a1', agentName: 'Ada', workspaceId: 'w1', answer: { kind: 'inline', options: [{ id: 'done', label: 'Done', tone: 'ok' }] } };
        const html = renderToStaticMarkup(<DeckOnDashboard items={[todo]} signals={QUIET} answering={null} onAnswer={() => {}} onOpenItem={() => {}} onNavigate={() => {}} now={NOW} />);
        expect(html).not.toContain('data-notice-toast=');
        const { button, label } = title(html);
        expect(button).toContain('truncate');
        expect(label).not.toContain('line-clamp-2');
    });
});

describe('which details are technical', () => {
    it('the error of a copy that failed, and the lines for the hosts file', () => {
        expect(copy().detailAs).toBe('output');
        expect(hosts().detailAs).toBe('output');
        const [reach] = reachDeckItems({ trust: { trusted: true, sites: 1, host: 'shop.gen', deferredFor: null, thumbprint: 't', at: NOW }, hosts: { added: ['shop.gen'], removed: [], manualBlock: BLOCK, at: NOW } });
        expect(reach).toMatchObject({ detail: BLOCK, detailAs: 'output' });
    });

    it('CONTROL: what is written in sentences is not', () => {
        const chat = notSavedDeckItem({ agentId: 'a1', agentName: 'Ada', workspaceId: null, state: { since: NOW, words: 'The disk is full.', lost: 0, label: 'Save now' } as never });
        for (const item of [survived(), update(), chat]) {
            expect(item.detail).toBeTruthy();
            expect(item.detailAs).toBeUndefined();
        }
    });

    it('it is said to genie-host with the window’s own errors, and nothing else is taken for it', () => {
        const taken = (item: unknown): DeckItem | undefined => {
            const tunnels = new ProtocolTunnels();
            tunnels.onConnection((c) => { c.send(JSON.stringify({ kind: 'welcome', connectionId: 'rc_1' })); });
            tunnels.receive('w', 'open', 't1', { window: 'main', label: 'x' }, () => {});
            tunnels.receive('w', 'notice', 't1', { errors: [item] }, () => {});
            return (tunnels.windowSnapshotOf('rc_1') as { deckItems?: DeckItem[] } | null)?.deckItems?.[0];
        };
        expect(taken(copy())).toMatchObject({ detail: copy().detail, detailAs: 'output' });
        expect(taken({ ...copy(), detailAs: 'files' })).toMatchObject({ detailAs: 'files' });
        expect(taken({ ...copy(), detailAs: 'html' })).not.toHaveProperty('detailAs');
        expect(taken(survived())).not.toHaveProperty('detailAs');
    });
});

describe('why an update was not installed, as the updater records it', () => {
    /** One install asked of the updater; what it recorded, and what it wrote to its log. */
    const install = async (port: Partial<UpdaterPort>, alive: boolean) => {
        const recorded: string[] = [], log: string[] = [];
        let listener: (event: UpdaterEvent) => void = () => {};
        let t = 0;
        const helper = runUpdaterHelper({
            link: async () => ({ call: async () => null, onEvent: (l: (event: UpdaterEvent) => void) => { listener = l; }, onClose: () => {} }) as never,
            port: { configure: () => {}, check: async () => ({ version: '2.0.1' }), download: async () => {}, quitAndInstall: () => {}, ...port },
            pid: 900,
            processes: async () => [],
            alive: () => alive,
            sleep: async (ms) => { t += ms; },
            now: () => t,
            quit: () => {},
            recordFailure: (reason) => { recorded.push(reason); },
            relaunch: () => {},
            log: (line) => { log.push(line); },
            caseInsensitive: false,
            schedule: () => () => {},
        });
        await new Promise((r) => setTimeout(r, 0));
        listener({ kind: 'request', id: 1, op: 'install', wait: { pids: [4242], installDir: '', boundMs: 1_000 } } as UpdaterEvent);
        await helper.done;
        return { recorded, log: log.join('\n') };
    };

    it('an install that failed: only why', async () => {
        const { recorded } = await install({ download: async () => { throw new Error('the disk is full'); } }, false);
        expect(recorded).toEqual(['the disk is full']);
    });

    it('a Genie that did not end: only why; its log still says what was not done', async () => {
        const { recorded, log } = await install({}, true);
        expect(recorded).toHaveLength(1);
        expect(recorded[0]).toMatch(/^Genie was still running from its install after 1 s — pid 4242 [(]Genie[)][.]/);
        expect(log).toContain('updater: the update was not installed: Genie was still running');
    });
});
