import { describe, expect, it } from 'vitest';
import { afterLook, APART_MS, type Look, type OwnName } from '../src/core/local-own-names.js';

/* Tynn #1610: a person removes a model in Ollama. Genie's own name for it holds the weights, so it goes too, but only on proof. */

const OWN: OwnName = { name: 'genie.local/agent/qwen3.5-4b:65536', original: 'qwen3.5:4b', missingSince: null };
const GONE = [OWN.name, 'other:1b'], THERE = [OWN.name, OWN.original], NONE: ReadonlySet<string> = new Set();
/** The looks one after another, each with its time; what the last one says. */
const looks = (all: ReadonlyArray<readonly [Look, number]>, busy = NONE, own: readonly OwnName[] = [OWN]) => all.reduce<{ own: readonly OwnName[]; remove: readonly string[] }>((was, [look, at]) => afterLook(was.own, look, busy, at), { own, remove: [] });

describe('when the original model is gone, Genie takes its own name away', () => {
    it('gone in two looks far enough apart: its own name goes, and nothing else', () => {
        expect(looks([[GONE, 1_000], [GONE, 1_000 + APART_MS]]).remove).toEqual([OWN.name]);
    });

    it('a list that was not read is not "gone"', () => {
        expect(looks([[null, 0], [null, APART_MS]]).remove).toEqual([]);
        expect(looks([[GONE, 0], [null, APART_MS]]).remove).toEqual([]);
        expect(looks([[null, 0], [GONE, APART_MS]]).remove).toEqual([]);
    });

    it('nor is an empty list, or one in which Genie\'s own name is missing as well', () => {
        for (const list of [[], ['other:1b']]) {
            expect(looks([[list, 0], [list, APART_MS]]).remove).toEqual([]);
            expect(looks([[list, 0], [GONE, APART_MS]]).remove).toEqual([]);
        }
    });

    it('one look is not enough, nor are two close together', () => {
        expect(looks([[GONE, 5]]).remove).toEqual([]);
        expect(looks([[GONE, 0], [GONE, APART_MS - 1]]).remove).toEqual([]);
    });

    it('fetched anew under the same name in between: the count begins again', () => {
        const was = looks([[GONE, 0], [THERE, 60_000], [GONE, APART_MS]]);
        expect(was.remove).toEqual([]);
        expect(was.own).toEqual([{ ...OWN, missingSince: APART_MS }]);
        expect(looks([[THERE, 0], [THERE, APART_MS]]).remove).toEqual([]);
    });

    it('a clock that was set back is not time that went by', () => {
        expect(looks([[GONE, 10 * APART_MS], [GONE, 0], [GONE, APART_MS - 1]]).remove).toEqual([]);
    });

    it('a name Genie did not write down is never removed, however much it looks like one of its own', () => {
        const like = 'genie.local/agent/other:65536';
        expect(looks([[[...GONE, like], 0], [[...GONE, like], APART_MS]]).remove).toEqual([OWN.name]);
        expect(looks([[[like], 0], [[like], APART_MS]], NONE, []).remove).toEqual([]);
    });

    it('not while a turn runs on it; after that turn it goes at the next look', () => {
        const busy = looks([[GONE, 0], [GONE, APART_MS]], new Set([OWN.name]));
        expect(busy.remove).toEqual([]);
        expect(afterLook(busy.own, GONE, NONE, APART_MS + 1).remove).toEqual([OWN.name]);
    });

    it('each name by itself: a turn on one does not hold another', () => {
        const two: OwnName = { name: 'genie.local/agent/b:65536', original: 'b:1b', missingSince: null }, list = [OWN.name, two.name];
        expect(looks([[list, 0], [list, APART_MS]], new Set([OWN.name]), [OWN, two]).remove).toEqual([two.name]);
    });
});
