import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOST_ACTIONS } from '../src/core/host-actions.js';
import { rendererSources, scanAsking } from './helpers/host-actions-scan.js';

/**
 * EVERYTHING THAT ASKS THE HOST FOR SOMETHING SHOWS IT (Tynn #1285). The scan reads the whole renderer and finds each Button,
 * menu item and sidebar item whose press reaches the host, each form that is sent there, and each switch, checkbox and list that asks
 * it when it is changed, however many components hand the handler on. One is right when it is a HostButton or a HostChoice, named on
 * src/core/host-actions.ts, or draws its own work with Fancy's `loading`.
 *
 * NOT_YET names, by file, how many do neither. It may only go DOWN: a new one starts right, and one on the list is lowered
 * here when it is put right. Some only open a form first, and stay counted until somebody has looked at them.
 */
const NOT_YET = new Map<string, number>([
    ['App.tsx', 1],
    ['DoctorApp.tsx', 1],
    ['components/AddForms.tsx', 3],
    ['components/CommandWindow.tsx', 1],
    ['components/ComplianceReviews.tsx', 4],
    ['components/ElevationPrompt.tsx', 2],
    ['components/FeatureSurfaces.tsx', 1],
    ['components/FlowEditorWindow.tsx', 3],
    ['components/HotkeyCapture.tsx', 2],
    ['components/ImportedAgents.tsx', 1],
    ['components/IssueWatchPanel.tsx', 3],
    ['components/MobileShell.tsx', 2],
    ['components/OffersDialog.tsx', 1],
    ['components/QuestionApp.tsx', 5],
    ['components/QuestionForm.tsx', 6],
    ['components/RendererNoticeBar.tsx', 1],
    ['components/RowMenu.tsx', 2],
    ['components/SafeModeBanner.tsx', 4],
    ['components/SaveToRepoDialog.tsx', 1],
    ['components/SilentCall.tsx', 1],
    ['components/TerminalCell.tsx', 1],
    ['components/TitleBar.tsx', 1],
    ['components/TynnProjectLink.tsx', 1],
]);

/**
 * LOOKED AT, AND RIGHT AS THEY ARE: the press shows something in this window at once, and it is that which says what goes on. By file
 * and name, with why; one that is gone, or shows its own work since, leaves this list.
 */
const OPENS_HERE = new Map<string, string>([
    ['components/Dashboard.tsx "add-from-git"', 'its form opens, and shows the list of repositories loading'],
    ['components/Dashboard.tsx "add-from-tynn"', 'its picker opens, and shows the projects loading'],
    ['components/Onboarding.tsx "add-from-git"', 'the same form'],
    ['components/Onboarding.tsx "add-from-tynn"', 'the same picker'],
    ['components/DeckRow.tsx data-deck-agent', 'the agent’s chat opens'],
    ['components/DeckRow.tsx "deck-open"', 'the agent’s chat opens, or the council’s page'],
    ['components/DeckRow.tsx data-deck-expand', 'the same: its questions are answered there, nothing unfolds here'],
    ['components/AddWorkspaceWizard.tsx "cancel-add"', 'the dialog closes; what is thrown away is Genie’s own copy of a clone, and never while a build may read it'],
    ['components/Workspace.tsx "remove-workspace"', 'asks first, in this window'],
    ['components/Workspace.tsx "cancel-remove"', 'closes that question'],
    ['components/Workspace.tsx "open-repo"', 'the workspace’s files open'],
    ['components/WorkspaceTabs.tsx "share-workspace"', 'its dialog opens, and shows the links loading'],
    ['components/NoticeToasts.tsx data-notice-more', 'unfolds the notices this window has already'],
    ['components/NoticeToasts.tsx data-notice-fewer', 'folds them again'],
    ['components/InboxFlyout.tsx "inbox-question"', 'the questions open under it, and say that they load'],
    ['components/InboxFlyout.tsx "inbox-remove-file"', 'takes a file off the message that is being written'],
    // The Genie browser's window: its main process does each of these at once, and why one was not done is said in the window's own line.
    ['components/GenieBrowserChrome.tsx data-browser-new-window', 'the other window opens'],
    ['components/GenieBrowserChrome.tsx data-browser-tab', 'the tab comes to the front'],
    ['components/GenieBrowserChrome.tsx "New tab"', 'the welcome page shows'],
    ['components/GenieBrowserChrome.tsx "Back"', 'the page moves, and its tab says that it loads'],
    ['components/GenieBrowserChrome.tsx "Forward"', 'the same'],
    ['components/GenieBrowserChrome.tsx "Reload"', 'the same'],
    ['components/GenieBrowserChrome.tsx "Show the sites of"', 'that computer’s sites take their place'],
    ['components/GenieBrowserChrome.tsx "Device viewport"', 'the page takes that size'],
    ['components/GenieBrowserChrome.tsx data-browser-restart', 'the window closes, and comes back'],
    ['components/GenieBrowserChrome.tsx data-browser-welcome-site', 'its tab opens, and says that it loads'],
    ['components/BrowserSitesRow.tsx "open-site"', 'the same'],
    ['components/BrowserSitesRow.tsx "more-sites"', 'the computer’s own menu opens'],
    ['components/BrowserQuestionModal.tsx data-browser-answer', 'the question closes, and the pages with it or not'],
    ['components/SingleSiteBar.tsx "Back"', 'the page moves, and the bar says that it loads'],
    ['components/SingleSiteBar.tsx "Forward"', 'the same'],
    ['components/SingleSiteBar.tsx {`Reload ${p.host}`}', 'the same'],
    ['components/SitePanel.tsx data-site-action', 'Restart: Genie asks first, in a question of its own'],
    ['components/FeatureSurfaces.tsx "remove-anyway-yes"', 'its question closes, and the version’s own button says "Removing…" until the host has answered'],
    ['components/FilesPanel.tsx data-file-act', 'its dialog opens, or the panel says over the tabs what goes on: the menu closes with the press'],
    ['components/FilesPanel.tsx data-file-row', 'its tab opens, and says that the file is read'],
    ['components/FilesPanel.tsx data-changed-file', 'the same'],
    ['components/FilesPanel.tsx data-file-open', 'its tab comes to the front'],
    ['components/FilesPanel.tsx "read-again"', 'the tab says again that the file is read'],
    ['components/FilesPanel.tsx "compare"', 'unfolds what this window has already'],
    ['components/FilesPanel.tsx "take-theirs"', 'puts the text this window was sent in place of what was typed'],
]);

const SOURCES = rendererSources(join(__dirname, '..', 'src', 'renderer'));
const all = scanAsking(SOURCES);
const named = (a: { file: string; label: string }) => `${a.file} ${a.label}`;
const found = all.filter((a) => a.how !== 'not-yet' || !OPENS_HERE.has(named(a)));
const count = (file: string) => found.filter((a) => a.file === file && a.how === 'not-yet').length;

describe('the whole renderer', () => {
    it('no file has more that do not show it than it is known for', () => {
        const over = [...new Set(found.map((a) => a.file))].filter((f) => count(f) > (NOT_YET.get(f) ?? 0))
            .flatMap((f) => found.filter((a) => a.file === f && a.how === 'not-yet').map((a) => `${a.file}:${a.line} ${a.label} asks ${a.asks}: use ${a.kind === 'choice' ? 'HostChoice' : a.kind === 'form' ? 'a submit button with loading' : 'HostButton'}`));
        expect(over).toEqual([]);
    });
    it('the numbers go down with the work: a file that has fewer is lowered here', () => {
        expect([...NOT_YET].filter(([f, n]) => count(f) < n).map(([f, n]) => `${f}: ${n}, now ${count(f)}`)).toEqual([]);
    });
    it('what was looked at is still there, and still draws nothing of its own', () => {
        expect([...OPENS_HERE.keys()].filter((name) => !all.some((a) => a.how === 'not-yet' && named(a) === name))).toEqual([]);
    });
    it('every action on the list has a button', () => {
        // An account's button, and a feature's, take their names from the action they send (pressOf, pressOfFeature).
        const text = [...SOURCES.values(), ...['account-settings.ts', 'feature-press.ts'].map((file) => readFileSync(join(__dirname, '..', 'src', 'core', file), 'utf8'))].join(' ');
        // An update's step is named through updateAction, which gives one of these for each.
        const unused = Object.keys(HOST_ACTIONS).filter((name) => !name.startsWith('update.') && !text.includes(`'${name}'`) && !text.includes(`"${name}"`));
        expect(unused).toEqual([]);
        expect(found.filter((a) => a.how === 'shown').length).toBeGreaterThan(20);
    });
});

describe('what the scan finds', () => {
    const kinds = (text: string) => scanAsking(new Map([['App.tsx', text]])).map((a) => a.how);
    it('a press that calls the bridge, itself or through functions of its own', () => {
        expect(kinds('function App() { return <Button onClick={() => { void bridge.stopAgent(1); }} />; }')).toEqual(['not-yet']);
        expect(kinds('function App() { const stops = useStops({ ask: (id) => bridge.stopAgent(id) }); return <Button onClick={() => stops.start(1)} />; }')).toEqual(['not-yet']);
        expect(kinds('function App() { const stop = () => { void go(); }; const go = async () => bridge.stopAgent(1); return <Button onClick={stop} />; }')).toEqual(['not-yet']);
    });
    it('by the name of a setter too: the bridge’s, and one of the component’s own, but not a state’s', () => {
        expect(kinds('function App() { return <Button onClick={() => { void bridge.agents.setMode(1); }} />; }')).toEqual(['not-yet']);
        expect(kinds('function App() { const setMode = (to) => { void bridge.agents.mode(to); }; return <Button onClick={() => setMode(1)} />; }')).toEqual(['not-yet']);
        expect(kinds('function App() { const [mode, setMode] = useState(bridge.mode); return <Button onClick={() => setMode(1)} />; }')).toEqual([]);
    });
    it('one handed down through components, a spread, an object of handlers and a wrapper', () => {
        const body = 'const Row = stable(RowBody); function RowBody({ ops }) { return <Button onClick={() => ops.onStop(1)} />; } function List(props) { return <Row {...props} />; }';
        expect(kinds(`${body} function App() { return <List ops={{ onStop: (id) => bridge.stopAgent(id) }} />; }`)).toEqual(['not-yet']);
        expect(kinds(`${body} function App() { return <List ops={{ onStop: (id) => log(id) }} />; }`)).toEqual([]);
    });
    it('a component of another file, by its import, and not one that only has its name', () => {
        const app = (from: string) => scanAsking(new Map([
            ['App.tsx', `import { Row } from '${from}'; function App() { return <Row onStop={() => bridge.stopAgent(1)} />; }`],
            ['a/Row.tsx', 'export function Row({ onStop }) { return <Button onClick={onStop} />; }'],
            ['b/Row.tsx', 'export function Row({ onStop }) { return <p />; }'],
        ])).map((a) => a.file);
        expect(app('./a/Row.js')).toEqual(['a/Row.tsx']);
        expect(app('./b/Row.js')).toEqual([]);
    });
    it('CONTROL: what tells the host that something is looked at is not what a press asks for', () => {
        const press = (then: string) => kinds(`function Row({ onPick }) { return <Button onClick={() => onPick(1)} />; } function App() { return <Row onPick={(id) => { bridge.openAgent(id); bridge.activityLog.see({ id }); ${then} }} />; }`);
        expect([press(''), press('void bridge.stopAgent(id);')]).toEqual([[], ['not-yet']]);
    });
    it('a menu item and a sidebar item too', () => {
        expect(kinds('function App() { return <Dropdown.Item onClick={() => bridge.stopAgent(1)} />; }')).toEqual(['not-yet']);
    });
    it('right: a HostButton, and a Button that draws its own work', () => {
        expect(kinds('function App() { return <><HostButton action="agent.stop" run={() => bridge.stopAgent(1)} /><Button loading={busy} onClick={() => bridge.stopAgent(1)} /></>; }')).toEqual(['shown', 'loading']);
    });
    it('a form that is sent, also with Enter: right when a button in it draws the work', () => {
        const form = (button: string) => scanAsking(new Map([['App.tsx', `function App() { return <form onSubmit={(e) => { e.preventDefault(); void bridge.addAgent(1); }}>${button}</form>; }`]])).map((a) => [a.kind, a.how]);
        expect(form('<Button type="submit">Add</Button>')).toEqual([['form', 'not-yet']]);
        expect(form('<Button type="submit" loading={busy}>Add</Button>')).toEqual([['form', 'loading']]);
        expect(kinds('function App() { return <form onSubmit={() => setOpen(false)}><Button type="submit" /></form>; }')).toEqual([]);
    });
    it('a switch, a checkbox and a list that ask the host when changed, by whatever name the handler is handed down', () => {
        const choices = (text: string) => scanAsking(new Map([['App.tsx', text]])).map((a) => [a.kind, a.how]);
        const down = (tag: string) => `function Row({ onModeChange }) { return ${tag}; } function App() { return <Row onModeChange={(v) => bridge.setMode(v)} />; }`;
        for (const tag of ['<Switch onCheckedChange={(on) => onModeChange(on)} />', '<Checkbox onCheckedChange={onModeChange} />', '<select onChange={(e) => onModeChange(e.target.value)} />', '<Select onValueChange={onModeChange} />']) expect(choices(down(tag)), tag).toEqual([['choice', 'not-yet']]);
        expect(choices(down('<HostChoice action="agent.setting" run={onModeChange}>{(at) => <Switch onCheckedChange={at.change} />}</HostChoice>'))).toEqual([['choice', 'shown']]);
        expect(choices('function App() { return <><Input onValueChange={setText} /><Dropdown onOpenChange={(open) => bridge.read(open)} /></>; }')).toEqual([]);
    });
    it('CONTROL: moving about in this window asks nothing', () => {
        expect(kinds('function App() { return <><Button onClick={() => navigate("/a")} /><Button onClick={() => setOpen(true)} /></>; }')).toEqual([]);
    });
});
