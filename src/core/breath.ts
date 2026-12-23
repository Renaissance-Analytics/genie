/** How long a long piece of work goes on before the loop runs once. */
export const BREATH_MS = 8;

/**
 * LONG WORK THAT LETS THE LOOP GO ON (Tynn #1251). Ask between steps: `null` = go on, else wait for it, and everything else that was ready
 * runs first. `const b = breath(); if (b !== null) await b;` costs a step nothing while there is time left.
 */
export function breather(ms = BREATH_MS): () => Promise<void> | null {
    let from = performance.now();
    return () => (performance.now() - from < ms ? null : new Promise<void>((done) => { setImmediate(() => { from = performance.now(); done(); }); }));
}
