import { describe, expect, it } from 'vitest';
import { branchProblem, folderProblem, lineProblem, quote, toldParts, variableProblem } from '../src/core/deploy-words.js';

/** WHAT SOMEBODY ELSE WROTE, IN A SENTENCE OF GENIE'S (Tynn #875). A provider's own names are not checked, only shown. */
describe('a text in quotes', () => {
    it('ends where it ends, on one line, with nothing unseen in it', () => {
        const text = `a” to “b${String.fromCodePoint(10)}c${String.fromCodePoint(0x202e)}d`;
        expect(quote(text)).toBe('“a" to "b[U+000A]c[U+202E]d”');
        expect(toldParts(`Deploy ${quote(text)} again`)).toEqual([{ text: 'Deploy ', given: false }, { text: 'a" to "b[U+000A]c[U+202E]d', given: true }, { text: ' again', given: false }]);
    });
    it('CONTROL: a sentence without one is Genie\'s own, all of it', () => { expect(toldParts('No cost')).toEqual([{ text: 'No cost', given: false }]); });
});

describe('what is taken', () => {
    it.each(['main', 'feat/x-1', 'release/2.1', 'ümlaut'])('the branch %s', (name) => { expect(branchProblem(name)).toBeNull(); });
    it.each(['a b', '-x', '/x', 'x/', 'a//b', 'a..b', 'x.lock', 'a/.b', 'a@{b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', '', '.x', 'x.'])('not the branch %j', (name) => { expect(branchProblem(name)).not.toBeNull(); });
    it.each(['web', 'apps/web shop', '.config/x', 'a..b'])('the folder %s', (name) => { expect(folderProblem(name)).toBeNull(); });
    it.each(['', '..', 'a/..', 'a/./b', '/a', 'a/', 'a//b', 'C:', `a${String.fromCodePoint(92)}b`])('not the folder %j', (name) => { expect(folderProblem(name)).not.toBeNull(); });
    it.each(['APP_ENV', '_x', 'a.b-c:d'])('the variable %s', (name) => { expect(variableProblem(name)).toBeNull(); });
    it.each(['', '1A', 'A B', 'A=B', 'Ä'])('not the variable %j', (name) => { expect(variableProblem(name)).not.toBeNull(); });
    it('exactly as long as it may be', () => { expect([lineProblem('It', 'x'.repeat(100)), lineProblem('It', 'x'.repeat(101))]).toEqual([null, 'It has more than 100 characters.']); });
});
