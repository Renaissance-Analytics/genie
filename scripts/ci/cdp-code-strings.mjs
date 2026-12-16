/**
 * PAGE CODE BUILT FROM VALUES, FOUND (test/cdp-code-strings.test.ts). A CDP row that pastes a value into the text of the
 * code it runs in a page (`cdp.evaluate(\`document.querySelector(${JSON.stringify(sel)})\`)`) is what GitHub's code
 * scanning flags as js/bad-code-sanitization. scripts/cdp-call.mjs passes values as arguments instead; this finds the
 * template literals that still splice them in:
 *
 *  - a template literal with any `${...}` given straight to evaluate( / ev( or as `expression:`, or to waitFor/waitOn
 *    as page code;
 *  - any template literal that pastes `${JSON.stringify(...)}` next to page code (document, window, querySelector ...),
 *    wherever it is built (a constant handed to evaluate later is the same code string).
 *
 * A small lexer, not a parser: it knows comments, quotes, regex literals and nested templates, which is all it needs.
 */
const PAGE_CODE = /\bdocument\b|\bwindow\b|querySelector|genieTest|new RegExp|\binnerText\b|\.click\(/;
const SERIALIZED = /\$\{\s*JSON\.stringify\(/;
// Straight into evaluation: evaluate(`...`), ev(`...`), { expression: `...` }.
const EVALUATED = /(?:\.evaluate|\bev)\s*\(\s*$|\bexpression\s*:\s*$/;
// Into a polling helper as a later argument (its first may be a label): page code only.
const POLLED = /\b(?:waitFor|waitOn|until)\s*\([^()`]*,\s*$/;

/** Every top-level template literal: { start, end, text, before } (text includes the backticks). */
function templates(src) {
    const out = [];
    let i = 0;
    const n = src.length;
    const regexAllowed = (at) => {
        let j = at - 1;
        while (j >= 0 && /\s/.test(src[j])) j--;
        if (j < 0) return true;
        if (/[(,=:[!&|?{};+\-*%<>~^]/.test(src[j])) return true;
        const word = /[A-Za-z_$]+$/.exec(src.slice(Math.max(0, j - 10), j + 1));
        return Boolean(word && /^(?:return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(word[0]));
    };
    // Skips code until the matching close brace (for `${ ... }`), returns the index after it.
    function skipCode(k, untilBrace) {
        let depth = 0;
        while (k < n) {
            const c = src[k];
            if (c === '/' && src[k + 1] === '/') { while (k < n && src[k] !== '\n') k++; continue; }
            if (c === '/' && src[k + 1] === '*') { const e = src.indexOf('*/', k + 2); k = e < 0 ? n : e + 2; continue; }
            if (c === '\'' || c === '"') { k = skipQuote(k, c); continue; }
            if (c === '`') {
                const end = skipTemplate(k);
                if (!untilBrace) out.push({ start: k, end, text: src.slice(k, end), before: src.slice(Math.max(0, k - 200), k) });
                k = end; continue;
            }
            if (c === '/' && regexAllowed(k)) { k = skipRegex(k); continue; }
            if (c === '{') depth++;
            if (c === '}') { if (untilBrace && depth === 0) return k + 1; depth--; }
            k++;
        }
        return k;
    }
    function skipQuote(k, q) {
        k++;
        while (k < n && src[k] !== q) { if (src[k] === '\\') k++; if (src[k] === '\n') break; k++; }
        return k + 1;
    }
    function skipRegex(k) {
        k++;
        let cls = false;
        while (k < n) {
            const c = src[k];
            if (c === '\\') { k += 2; continue; }
            if (c === '\n') return k;
            if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) break;
            k++;
        }
        k++;
        while (k < n && /[a-z]/i.test(src[k])) k++;
        return k;
    }
    function skipTemplate(k) {
        k++;
        while (k < n) {
            const c = src[k];
            if (c === '\\') { k += 2; continue; }
            if (c === '`') return k + 1;
            if (c === '$' && src[k + 1] === '{') { k = skipCode(k + 2, true); continue; }
            k++;
        }
        return k;
    }
    skipCode(i, false);
    return out;
}

/** The template literals in `src` that build page code from values, each with its 1-based line. */
export function findSplicedEvaluations(src) {
    const found = [];
    for (const t of templates(src)) {
        if (!t.text.includes('${')) continue;
        const handed = EVALUATED.test(t.before) || (POLLED.test(t.before) && PAGE_CODE.test(t.text));
        const serialized = SERIALIZED.test(t.text) && PAGE_CODE.test(t.text);
        if (!handed && !serialized) continue;
        found.push({ line: src.slice(0, t.start).split('\n').length, text: t.text.slice(0, 120).replace(/\s+/g, ' ') });
    }
    return found;
}
