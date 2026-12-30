import { build, type Rollup } from 'vite';
import { describe, expect, it } from 'vitest';
import preload from '../vite.preload.config.js';

/**
 * A SANDBOXED PRELOAD LOADS ELECTRON AND NOTHING ELSE. One other package left outside its bundle and the whole preload is refused:
 * the window opens without its bridge and shows an empty Genie (Tynn #1360). Built here as `build:preload` builds it, and kept in memory.
 */
const REQUIRES = /[^.\w]require\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
describe('what a preload loads', () => {
    it('only Electron, in every preload Genie has', async () => {
        const made = await build({ configFile: false, logLevel: 'silent', build: { ...preload.build, write: false } });
        const chunks = [made].flat().flatMap((one) => ('output' in one ? one.output : [])).filter((one): one is Rollup.OutputChunk => one.type === 'chunk');
        const entries = chunks.filter((chunk) => chunk.isEntry);
        expect(entries.map((chunk) => chunk.fileName)).toContain('preload.cjs');
        expect(entries.length).toBeGreaterThan(5);
        // The gauge: the one package it may load is seen in the bundle.
        expect([...entries.find((chunk) => chunk.fileName === 'preload.cjs')!.code.matchAll(REQUIRES)].map((found) => found[1])).toContain('electron');
        const outside = Object.fromEntries(entries.map((chunk) => [chunk.fileName, [...chunk.code.matchAll(REQUIRES)].map((found) => found[1]).filter((path) => path !== 'electron')]));
        expect(outside).toEqual(Object.fromEntries(entries.map((chunk) => [chunk.fileName, []])));
    }, 60_000);
});
