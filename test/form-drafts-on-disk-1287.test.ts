// @vitest-environment happy-dom
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FORM_CHARS, aboutRecord, formKey, ofWorkspace, readFormWords } from '../src/core/form-drafts.js';
import { FormDraftStore } from '../src/main/form-draft-store.js';
import { FORMS_KEY, browserForms } from '../src/renderer/kept-forms-device.js';

/** WHAT IS TYPED IN A FORM IS THERE WHEN GENIE OPENS AGAIN (Tynn #1287): the real store over a real folder. */
let home: string;
const said: string[] = [];
const open = () => FormDraftStore.open(home, { log: (line) => said.push(line), delayMs: 5 });
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-forms-1287-')); said.length = 0; localStorage.clear(); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const KEY = formKey('ws', 'new-slice');

describe('a form’s name', () => {
    it('no two workspaces, forms or records share one', () => {
        expect(new Set([formKey('a', 'b', 'c'), formKey('a/b', 'c'), formKey('a', 'b/c'), formKey('a', 'b')]).size).toBe(4);
    });
    it('belongs to its own workspace, and not to one whose name begins the same', () => {
        expect(ofWorkspace(formKey('ws', 'x'), 'ws')).toBe(true);
        expect(ofWorkspace(formKey('ws2', 'x'), 'ws')).toBe(false);
        expect(ofWorkspace(formKey('a/b', 'x'), 'a')).toBe(false);
        expect([aboutRecord(formKey('ws', 'x', 'r1'), 'r1'), aboutRecord(formKey('ws', 'x', 'r12'), 'r1'), aboutRecord(formKey('r1', 'x'), 'r1')]).toEqual([true, false, false]);
    });
});

describe('the store', () => {
    it('gives back what was typed, by machine and form, after Genie was closed', () => {
        const store = open();
        store.save('', KEY, { title: 'Ship it', picks: ['a'] });
        store.save('studio', KEY, { title: 'Another machine' });
        store.flush();
        expect(open().all()).toEqual({ '': { [KEY]: { title: 'Ship it', picks: ['a'] } }, studio: { [KEY]: { title: 'Another machine' } } });
    });
    it('is written by itself a moment after the typing pauses', async () => {
        open().save('', KEY, { title: 'Ship it' });
        await expect.poll(() => open().all()['']?.[KEY]).toEqual({ title: 'Ship it' });
    });
    it('let go, it is gone from the disk', () => {
        const store = open();
        store.save('', KEY, { title: 'Ship it' });
        store.flush();
        expect(readFileSync(join(home, 'form-drafts.json'), 'utf8')).toContain('Ship it');
        store.save('', KEY, null);
        store.flush();
        expect(readFileSync(join(home, 'form-drafts.json'), 'utf8')).not.toContain('Ship it');
        expect(open().all()).toEqual({});
    });
    it.skipIf(process.platform === 'win32')('is the owner’s alone to read', () => {
        const store = open();
        store.save('', KEY, { title: 'Ship it' });
        store.flush();
        expect(statSync(join(home, 'form-drafts.json')).mode & 0o777).toBe(0o600);
    });
    it('a file that cannot be read is set aside, never written over', () => {
        writeFileSync(join(home, 'form-drafts.json'), '{ "format": 1, "forms": { ');
        const store = open();
        store.save('', KEY, { title: 'Ship it' });
        store.flush();
        const aside = readdirSync(home).filter((name) => name.includes('.unreadable-'));
        expect(aside).toHaveLength(1);
        expect(readFileSync(join(home, aside[0]!), 'utf8')).toBe('{ "format": 1, "forms": { ');
        expect(said.join()).toContain('could not be read');
        expect(open().all()['']).toEqual({ [KEY]: { title: 'Ship it' } });
    });
    it('what is no form’s words is not taken', () => {
        expect(readFormWords({ title: 'x' })).toEqual({ title: 'x' });
        for (const raw of [null, undefined, 'x', 3, [], {}, { title: 'x'.repeat(FORM_CHARS) }]) expect(readFormWords(raw)).toBeNull();
    });
});

describe('a browser, which has no disk of ours', () => {
    it('keeps the words in its own storage and gives them back on the next visit', async () => {
        const port = browserForms(localStorage, 5);
        port.save('', KEY, { title: 'Ship it' });
        port.flush();
        expect(await browserForms(localStorage).load()).toEqual({ '': { [KEY]: { title: 'Ship it' } } });
        port.save('', KEY, null);
        port.flush();
        expect(localStorage.getItem(FORMS_KEY)).not.toContain('Ship it');
    });
});
