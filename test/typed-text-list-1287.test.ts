import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TYPED_TEXT, type TypedText } from '../src/core/typed-text.js';
import { rendererSources } from './helpers/host-actions-scan.js';
import { drawnAnewByValue, textFields } from './helpers/text-fields-scan.js';

/**
 * EVERY FIELD A PERSON TYPES IN IS ON THE LIST (Tynn #1287), with what becomes of its words. OPEN is how many are kept only for as
<<<<<<< HEAD
 * long as their form is open: it may only go down. A new form's own field counts when it comes; none that was kept is given up for it (102: the names of a cloud account, Tynn #752; 103: those of a new AWS profile, Tynn #1462; 61: most forms keep their words now; 52: those of the Hosting page, Tynn #1360; 54: the amount and currency of a deployment rule, Tynn #883).
 */
const OPEN = 54;
=======
 * long as their form is open: it may only go down. A new form's own field counts when it comes; none that was kept is given up for it (102: the names of a cloud account, Tynn #752; 103: those of a new AWS profile, Tynn #1462; 61: most forms keep their words now; 52: those of the Hosting page, Tynn #1360; 53: the vote weights of a council, there before and not seen by the scan, Tynn #1285).
 */
const OPEN = 53;
>>>>>>> feat/deploy-tool-875

const SOURCES = rendererSources(join(__dirname, '..', 'src', 'renderer'));
const found = textFields(SOURCES);
const kindOf = (file: string, id: string): TypedText | undefined => (Object.hasOwn(TYPED_TEXT, file) ? TYPED_TEXT[file]![id] : undefined);

describe('the whole renderer', () => {
    it('no field is missing from the list', () => {
        expect(found.length).toBeGreaterThan(130);
        expect(found.filter((f) => kindOf(f.file, f.id) === undefined).map((f) => `${f.file}:${f.line} ${f.id}: name it in src/core/typed-text.ts`)).toEqual([]);
    });
    it('nothing on the list is gone from the renderer', () => {
        const there = new Set(found.map((f) => `${f.file} ${f.id}`));
        expect(Object.entries(TYPED_TEXT).flatMap(([file, fields]) => Object.keys(fields).map((id) => `${file} ${id}`)).filter((x) => !there.has(x))).toEqual([]);
    });
    it('the ones kept only while their form is open go down, never up', () => {
        expect(Object.values(TYPED_TEXT).flatMap((fields) => Object.values(fields)).filter((k) => k === 'open')).toHaveLength(OPEN);
    });
    it('a form whose words are said to be kept hands them to the keeper, and none with a secret in it does', () => {
        // The chat box and the questions have keepers of their own.
        const own = ['components/ChatFlyout.tsx', 'components/QuestionForm.tsx'];
        const having = (kind: TypedText) => Object.entries(TYPED_TEXT).filter(([file, fields]) => !own.includes(file) && Object.values(fields).includes(kind)).map(([file]) => file);
        const keeps = (file: string) => ['useFormHere(', 'useKeptForm('].some((call) => SOURCES.get(file)!.includes(call));
        expect(having('kept').length).toBeGreaterThan(7);
        expect(having('kept').filter((file) => !keeps(file))).toEqual([]);
        expect(having('secret').filter(keeps)).toEqual([]);
    });
    it('a password and a code are secrets', () => {
        const secret = found.filter((f) => f.type === 'password' || /^(?:pin|code|password)$/.test(f.id));
        expect(secret.length).toBeGreaterThan(3);
        expect(secret.filter((f) => kindOf(f.file, f.id) !== 'secret').map((f) => `${f.file}:${f.line} ${f.id}`)).toEqual([]);
    });
    it('no form or field is drawn anew by a newer value', () => {
        expect(drawnAnewByValue(SOURCES)).toEqual([]);
    });
});

describe('what the scan finds', () => {
    const ids = (body: string) => textFields(new Map([['a.tsx', `function A() { return <>${body}</>; }`]])).map((f) => f.id);
    it('a field by its name, its spoken name, its label, its mark, its placeholder', () => {
        expect(ids('<Input name="n" label="L" /><input aria-label="Say" placeholder="p" /><Textarea label="L" /><input data-field="x" /><textarea placeholder="p" /><input />')).toEqual(['n', 'Say', 'L', 'data-field=x', 'p', 'input']);
    });
    it('CONTROL: what is picked or only read is no typed text', () => {
        expect(ids('<input type="checkbox" name="a" /><input type="hidden" name="b" /><Input readOnly name="c" /><Input readOnly={true} name="e" /><Select name="d" />')).toEqual([]);
    });
    it('a field that is read-only while its words are sent', () => {
        expect(ids('<Input readOnly={busy} name="n" />')).toEqual(['n']);
    });
    it('a key that a newer value changes, and not one that only says which', () => {
        const keys = (body: string) => drawnAnewByValue(new Map([['a.tsx', `function A() { return <>${body}</>; }`]]));
        expect(keys("<RuleForm key={s.version} /><form key={url ?? ''} /><Input key={`${id}:${tab.url}`} />")).toHaveLength(3);
        expect(keys('<RuleForm key={s.id} /><form key={id} />')).toEqual([]);
    });
});
