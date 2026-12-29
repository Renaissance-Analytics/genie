// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formKey, type FormWords } from '../src/core/form-drafts.js';
import { NewerValue, formsOf, keepFormsWith, useKeptForm, useKeptOver, whenDeleted, type FormsPort, type KeptForm } from '../src/renderer/kept-forms.js';
import { useSend } from '../src/renderer/typed.js';

/** A FORM'S WORDS OUTLIVE THE FORM (Tynn #1287): held by the window and handed to this device, until saved, cancelled or cleared. */
let host: HTMLDivElement, root: Root;
let disk: Record<string, Record<string, FormWords>>;
const port = (): FormsPort => ({ load: async () => structuredClone(disk), save: (h, k, words) => { if (words) (disk[h] ??= {})[k] = structuredClone(words) as FormWords; else delete disk[h]?.[k]; } });
let ws = 0, W = '';
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    disk = {}; W = `ws${ws += 1}`; formsOf(''); await keepFormsWith(port());
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

let form: KeptForm;
function Form({ workspace = W, record = '' }: { workspace?: string; record?: string }) {
    form = useKeptForm(formKey(workspace, 'new-slice', record));
    const [title, setTitle] = form.field('title', '');
    return <input value={title} onChange={(e) => setTitle(e.target.value)} />;
}
const draw = (what: React.ReactNode) => act(async () => { root.render(what); });
const field = () => host.querySelector('input')!;
const type = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text); field().dispatchEvent(new Event('input', { bubbles: true })); });
const KEY = () => formKey(W, 'new-slice');

describe('what is typed in a form', () => {
    it('is there again when the form was closed and opened, and is on the disk as it is typed', async () => {
        await draw(<Form />);
        await type('Ship it');
        expect(disk['']?.[KEY()]).toEqual({ title: 'Ship it' });
        await draw(null);
        await draw(<Form />);
        expect(field().value).toBe('Ship it');
    });
    it('is there again after a restart, also when the form was drawn before the disk was read; what is typed meanwhile wins', async () => {
        const other = formKey(W, 'new-slice', 'r2');
        disk = { '': { [KEY()]: { title: 'From before' }, [other]: { title: 'Old' } } };
        await draw(<><Form /></>);
        expect(field().value).toBe('');
        await act(async () => { await keepFormsWith(port()); });
        expect(field().value).toBe('From before');
        await draw(<Form key="r2" record="r2" />);
        const read = structuredClone(disk);
        await type('New');
        // The disk answers with what it held before that was typed.
        await act(async () => { await keepFormsWith({ ...port(), load: async () => read }); });
        expect(field().value).toBe('New');
    });
    it('never shows in another workspace, for another record, or on another machine', async () => {
        await draw(<Form />);
        await type('Ship it');
        await draw(<Form workspace={`${W}b`} />);
        expect(field().value).toBe('');
        await draw(<Form record="r9" />);
        expect(field().value).toBe('');
        await draw(<Form />);
        await act(async () => { formsOf('studio'); });
        expect(field().value).toBe('');
        await type('There');
        await act(async () => { formsOf(''); });
        expect(field().value).toBe('Ship it');
        expect(disk.studio?.[KEY()]).toEqual({ title: 'There' });
    });
    it('emptied by the person, or dropped, it is gone from the disk', async () => {
        await draw(<Form />);
        await type('Ship it');
        await type('');
        expect(disk['']?.[KEY()]).toBeUndefined();
        await type('Again');
        await act(async () => { form.drop(); });
        expect(field().value).toBe('');
        expect(disk['']?.[KEY()]).toBeUndefined();
    });
    it('a save of one machine’s form ends that machine’s words, also when the window has moved to another', async () => {
        await draw(<Form />);
        await type('Ship it');
        const started = form;
        await act(async () => { formsOf('studio'); });
        await type('There');
        await act(async () => { started.drop(); });
        expect(field().value).toBe('There');
        expect(disk['']?.[KEY()]).toBeUndefined();
    });
    it('goes when its workspace is deleted, on the machine it was deleted on, and no other workspace’s with it', async () => {
        const other = `${W}b`;
        await draw(<Form workspace={other} />);
        await type('Stays');
        await draw(<Form />);
        await type('Ship it');
        const deleted = whenDeleted({ workspace: W });
        await act(async () => { formsOf('studio'); });
        await type('There');
        await act(async () => { deleted(); });
        expect(field().value).toBe('There');
        expect(disk['']).toEqual({ [formKey(other, 'new-slice')]: { title: 'Stays' } });
    });
    it('goes on the machine it was deleted on, also when the one shown by then has nothing typed', async () => {
        await draw(<Form />);
        await type('Ship it');
        const deleted = whenDeleted({ workspace: W });
        await act(async () => { formsOf('studio'); });
        await act(async () => { deleted(); });
        expect(disk['']).toEqual({});
    });
    it('goes when the record it is about is deleted; the workspace’s other forms stay', async () => {
        await draw(<Form />);
        await type('Ship it');
        await draw(<Form record="agent_1" />);
        await type('About it');
        await act(async () => { whenDeleted({ record: 'agent_1' })(); });
        expect(field().value).toBe('');
        expect(disk['']).toEqual({ [KEY()]: { title: 'Ship it' } });
    });
});

describe('a form that is saved', () => {
    let send: ReturnType<typeof useSend>;
    function Sends() { send = useSend(); return <Form />; }
    it('lets its words go on a yes, also when it was closed meanwhile, and keeps them on a no', async () => {
        await draw(<Sends />);
        await type('Ship it');
        await act(async () => { await send.send(async () => ({ ok: false, reason: 'No.' }), () => {}, form.drop); });
        expect(disk['']?.[KEY()]).toEqual({ title: 'Ship it' });
        let yes: (v: unknown) => void = () => {};
        const { drop } = form;
        act(() => { void send.send(() => new Promise((r) => { yes = r; }), () => {}, drop); });
        await draw(null);
        await act(async () => { yes({ ok: true }); });
        expect(disk['']?.[KEY()]).toBeUndefined();
    });
});

describe('a value the host holds, changed elsewhere while it is typed over', () => {
    function Over({ now }: { now: string }) {
        const f = useKeptForm(formKey(W, 'slice', '7'));
        const over = useKeptOver(f, 'title', now);
        return <><input value={over.value} onChange={(e) => over.put(e.target.value)} /><NewerValue over={over} /></>;
    }
    const offered = () => host.querySelector('[data-form-newer]')?.textContent ?? null;
    const press = (action: string) => act(async () => { host.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); });
    it('follows the host until it is typed in; then the newer value stands beside it and takes nothing away', async () => {
        await draw(<Over now="One" />);
        await draw(<Over now="Two" />);
        expect(field().value).toBe('Two');
        await type('Mine');
        expect(offered()).toBeNull();
        await draw(<Over now="Three" />);
        expect(field().value).toBe('Mine');
        expect(offered()).toContain('Three');
        // Closed and opened again: still both.
        await draw(null);
        await draw(<Over now="Three" />);
        expect(field().value).toBe('Mine');
        expect(offered()).toContain('Three');
    });
    it('the person takes the newer one, or keeps their own', async () => {
        await draw(<Over now="One" />);
        await type('Mine');
        await draw(<Over now="Two" />);
        await press('keep-mine');
        expect([field().value, offered()]).toEqual(['Mine', null]);
        await draw(<Over now="Three" />);
        await press('take-newer');
        expect([field().value, offered()]).toEqual(['Three', null]);
        expect(disk['']).toEqual({});
    });
    it('once the host holds what was typed, it follows the host again', async () => {
        await draw(<Over now="One" />);
        await type('Mine');
        await draw(<Over now="Mine" />);
        expect(disk['']).toEqual({});
        await draw(<Over now="Later" />);
        expect(field().value).toBe('Later');
    });
});
