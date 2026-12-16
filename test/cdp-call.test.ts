import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { callFunction, callFunctionParams } from '../scripts/cdp-call.mjs';

/*
 * VALUES GO INTO A PAGE AS ARGUMENTS, NEVER AS CODE TEXT. The CDP rows built page code as strings with the values pasted
 * in, `${JSON.stringify(selector)}`; GitHub's code scanning flags that (js/bad-code-sanitization), and alerts #180-#197
 * were all that pattern in CI-only scripts, each one dismissed by hand. scripts/cdp-call.mjs runs a fixed function in the
 * page with the values as CDP call arguments, and the rows below no longer build code from values.
 */
describe('callFunction: a fixed function, the values as arguments', () => {
    it('sends the function source unchanged and each value as a CDP argument, so no value is spliced into code', async () => {
        const sent: { method: string; params: Record<string, unknown> }[] = [];
        const send = async (method: string, params: Record<string, unknown> = {}) => {
            sent.push({ method, params });
            if (method === 'Runtime.evaluate') return { id: 1, result: { result: { type: 'object', objectId: 'global-1' } } };
            return { id: 2, result: { result: { type: 'boolean', value: true } } };
        };
        const fn = (sel: string) => Boolean(sel);
        const nasty = `'); alert(1); ('"\`\${x}`;
        const frame = await callFunction(send, fn, [nasty, { a: [1, 2] }, null]);
        expect(frame.result.result.value).toBe(true);
        expect(sent.map((s) => s.method)).toEqual(['Runtime.evaluate', 'Runtime.callFunctionOn']);
        const call = sent[1]!.params;
        expect(call.objectId).toBe('global-1');
        expect(call.functionDeclaration).toBe(fn.toString());
        expect(String(call.functionDeclaration)).not.toContain('alert');
        expect(call.arguments).toEqual([{ value: nasty }, { value: { a: [1, 2] } }, { value: null }]);
        expect(call).toMatchObject({ returnByValue: true, awaitPromise: true });
    });

    it('refuses code text: it takes a function, never a string', () => {
        expect(() => callFunctionParams('document.title' as unknown as () => unknown)).toThrow(/not code text/);
    });

    it("a CDP error on the global lookup comes back as the frame, for the row's own unwrap to throw", async () => {
        const frame = await callFunction(async () => ({ id: 1, error: { message: 'Target closed' } }), () => 1);
        expect(frame.error).toEqual({ message: 'Target closed' });
    });
});

/*
 * THE ROWS CODE SCANNING FLAGGED NO LONGER BUILD PAGE CODE FROM VALUES. A line that pastes a serialized value
 * (`${JSON.stringify(x)}`, or toolchain-real's `${sel(x)}`) next to page code (document, window, querySelector, genieTest,
 * RegExp) is the flagged pattern. Logging a value (console.log, check, track) stays allowed: it is never run as code.
 */
const MIGRATED = ['question-visuals', 'toolchain-real', 'accounts-popover', 'chat-long-lines', 'dashboard-notices', 'dashboard-table'];
const SPLICED = /\$\{(?:JSON\.stringify|sel)\(/;
const PAGE_CODE = /\bdocument\b|\bwindow\b|querySelector|genieTest|new RegExp|\binnerText\b|\.click\(/;

describe('the CDP rows code scanning flagged pass values as arguments', () => {
    for (const name of MIGRATED) {
        it(`${name}-cdp.mjs splices no value into page code`, () => {
            const lines = readFileSync(new URL(`../scripts/${name}-cdp.mjs`, import.meta.url), 'utf8').split('\n');
            const spliced = lines.map((line, i) => ({ n: i + 1, line })).filter(({ line }) => SPLICED.test(line) && PAGE_CODE.test(line));
            expect(spliced.map(({ n, line }) => `${n}: ${line.trim().slice(0, 140)}`)).toEqual([]);
        });
    }
});
