import { describe, expect, it } from 'vitest';
import { callFunction, callFunctionParams } from '../scripts/cdp-call.mjs';

/*
 * VALUES GO INTO A PAGE AS ARGUMENTS, NEVER AS CODE TEXT. The CDP rows built page code as strings with the values pasted
 * in, `${JSON.stringify(selector)}`; GitHub's code scanning flags that (js/bad-code-sanitization), and alerts #180-#197
 * were all that pattern in CI-only scripts, each one dismissed by hand. scripts/cdp-call.mjs runs a fixed function in the
 * page with the values as CDP call arguments, and test/cdp-code-strings.test.ts keeps the rows from building code from values again.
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

    it('a page that reloads between the global lookup and the call is looked up again (no stale context)', async () => {
        // Measured (accounts-popover, Linux, 1216-220518-fab5d4): "Cannot find context with specified id" when the page
        // navigated between Runtime.evaluate(globalThis) and Runtime.callFunctionOn. One evaluate never had that window.
        let lookups = 0, calls = 0;
        const send = async (method: string) => {
            if (method === 'Runtime.evaluate') { lookups++; return { id: 1, result: { result: { type: 'object', objectId: `global-${lookups}` } } }; }
            calls++;
            if (calls === 1) return { id: 2, error: { code: -32000, message: 'Cannot find context with specified id' } };
            return { id: 3, result: { result: { type: 'number', value: 7 } } };
        };
        const frame = await callFunction(send, () => 7);
        expect(frame.result.result.value).toBe(7);
        expect([lookups, calls]).toEqual([2, 2]);
    });

    it("a CDP error on the global lookup comes back as the frame, for the row's own unwrap to throw", async () => {
        const frame = await callFunction(async () => ({ id: 1, error: { message: 'Target closed' } }), () => 1);
        expect(frame.error).toEqual({ message: 'Target closed' });
    });
});
