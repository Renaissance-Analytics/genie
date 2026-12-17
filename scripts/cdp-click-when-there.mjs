/**
 * CLICK WHAT A PERSON CLICKS, ONCE IT IS THERE (gate 1217-012919-66af55, windows/migrate-single-install). update-cdp.mjs
 * clicked the header's update button straight after closing What's new; the installed app (2.0.0-beta.66.1) had the
 * button at check 6 and none a moment later, and the row threw "Cannot read properties of null (reading 'click')" with
 * nothing to say what the page showed. Earlier gates passed the same step: a race in the row, not a missing button.
 *
 * clickWhenThere(evaluate, clickExpression, ms) runs a FIXED expression (no values pasted in: test/cdp-code-strings) that
 * clicks the element and returns true, or returns false when it is not on the page; it polls until the click happened or
 * `ms` ran out, and a page that throws while it navigates is asked again. Returns whether it clicked.
 * test/cdp-click-when-there.test.ts holds it.
 */
export async function clickWhenThere(evaluate, clickExpression, ms = 15_000, step = 250) {
    const end = Date.now() + ms;
    for (;;) {
        try { if ((await evaluate(clickExpression)) === true) return true; } catch { /* the page is navigating: ask again */ }
        if (Date.now() >= end) return false;
        await new Promise((r) => setTimeout(r, step));
    }
}
