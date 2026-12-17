/**
 * VALUES GO INTO A PAGE AS ARGUMENTS, NEVER AS CODE TEXT. A row that wants `document.querySelector(sel)` in the page used to
 * build the expression as a string, `cdp.evaluate(\`document.querySelector(${JSON.stringify(sel)})\`)`. The selectors are
 * constants, so it was never exploitable, but code built from strings is what GitHub's code scanning flags
 * (js/bad-code-sanitization), and every row that copied the pattern raised another alert for the owner to dismiss.
 *
 * callFunction runs a FIXED function in the page: Runtime.callFunctionOn with the function's own source and the values as
 * CDP call arguments (`{ value }`), so nothing about the values is ever parsed as code. The function is serialized with
 * toString(), so it must not close over anything in Node: everything it needs comes in as an argument.
 *
 * `send(method, params)` is the row's own CDP send and resolves to the raw frame ({ id, result } or { id, error }).
 * The result is the callFunctionOn frame, in the same shape Runtime.evaluate's frame has, so the row unwraps it as it
 * already unwraps evaluate's. test/cdp-call.test.ts holds the rule.
 */
export function callFunctionParams(fn, args = []) {
    if (typeof fn !== 'function') throw new TypeError('callFunction takes a function to run in the page, not code text');
    return { functionDeclaration: fn.toString(), arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true };
}

// The page navigated or reloaded between the global lookup and the call: its old global is gone. One Runtime.evaluate
// never had that window, so the call looks the page up again (measured: accounts-popover, "Cannot find context").
const STALE = /Cannot find context|Cannot find object|Execution context was destroyed|Inspected target navigated/i;

export async function callFunction(send, fn, args = []) {
    const params = callFunctionParams(fn, args);
    let frame = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        const global = await send('Runtime.evaluate', { expression: 'globalThis' });
        if (global?.error) return global;
        const objectId = global?.result?.result?.objectId;
        if (!objectId) return { error: { message: 'the page gave no global object to call the function on' } };
        frame = await send('Runtime.callFunctionOn', { objectId, ...params });
        if (!STALE.test(String(frame?.error?.message ?? ''))) return frame;
    }
    return frame;
}
