import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * A KNOWN-VULNERABLE PACKAGE STAYS OUT OF THE LOCKFILE (Dependabot alert #75, GHSA-hp3w-g68c-fv3c: sprintf-js ≤ 1.1.3,
 * denial of service through unbounded precision specifiers; no patched release exists).
 *
 * It came in at BUILD time only: electron-builder → app-builder-lib → @electron/get@3 → global-agent@3 → roarr@2 →
 * sprintf-js. app-builder-lib (electron-builder 26.15.3, the latest) still pins @electron/get ^3; @electron/get@5 (what
 * electron itself uses) dropped global-agent, and global-agent@4 dropped roarr. So the override is global-agent ^4.1.3 —
 * CommonJS, still exporting the `bootstrap` @electron/get@3 requires (and only when ELECTRON_GET_USE_PROXY is set, inside
 * a try). Counted against the lockfile, so a reinstall that drifts back is red here, not a fresh alert weeks later.
 */
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version?: string }> };
const installed = (name: string): Array<{ at: string; version: string }> =>
    Object.entries(lock.packages)
        .filter(([at]) => at === `node_modules/${name}` || at.endsWith(`/node_modules/${name}`))
        .map(([at, p]) => ({ at, version: p.version ?? '' }));

describe('the lockfile', () => {
    it('carries no sprintf-js and no roarr (the chain that brought it)', () => {
        expect(installed('sprintf-js')).toEqual([]);
        expect(installed('roarr')).toEqual([]);
    });

    it('global-agent is 4.x wherever it is installed — and it IS installed (the override is what is under test)', () => {
        const ga = installed('global-agent');
        expect(ga.length).toBeGreaterThan(0);
        expect(ga.filter((g) => !g.version.startsWith('4.'))).toEqual([]);
    });

    it('the override is declared in package.json, so a fresh install resolves the same', () => {
        const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { overrides?: Record<string, unknown> };
        expect(pkg.overrides?.['global-agent']).toBe('^4.1.3');
    });
});

/**
 * THE DECEMBER 2026 ALERTS (Dependabot #95-#123): tar, cross-spawn, ws, minimatch, glob. Every copy counted against the
 * lockfile, so a reinstall that drifts back to a vulnerable copy is red here.
 *
 * - tar < 8.0.2 (#96-#98, #100-#105, #107-#115, #122, #123): app-builder-lib still asks ^7.5.7 and node-gyp 12 ^7, so the
 *   override is scoped to app-builder-lib's subtree (tar ^8.0.2). tar 8 dropped the stream API that node-gyp 12 pipes
 *   into (`pipeline(res, tar.extract({...}))`); node-gyp 13 is the release written for tar 8, so @electron/rebuild gets
 *   node-gyp ^13.2.0 (its only breaking change is the Node range, which Genie's own >=22.16 sits inside on 22.22+).
 *   app-builder-lib calls only `create({ file, ... }, [dir])` and `extract({ file, cwd, strip })`, both kept in tar 8.
 * - cross-spawn < 7.1.1 (#107, #121): both parents ask ^7.0.x, so the lockfile moves; no override.
 * - ws < 8.23.0 (#106): a direct dependency; its floor in package.json is raised.
 * - minimatch 7.4.0-11.0.7 (#95, #118): the existing global override's floor moves to ^11.0.8. The 3.x and 5.x copies
 *   are outside both advisories' ranges.
 * - glob <= 14.0.5 (#119): NOT closable without breaking a caller. glob 7.2.3 stays for @electron/asar 3.4.1 (pinned
 *   exactly by app-builder-lib; `promisify(glob.glob)` in its crawl) and rimraf 2.6.3 under temp under
 *   electron-winstaller (`glob(p, opts, cb)`); glob 9+ has no callback API and its CommonJS export is not callable. The
 *   test pins that exception to exactly those two parents, so any other path to an old glob is red.
 */
type LockPackage = { version?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
const lockPackages = lock.packages as Record<string, LockPackage>;
const parts = (v: string): [number, number, number] => {
    const [major = 0, minor = 0, patch = 0] = (v.split('-')[0] ?? '').split('.').map((n) => Number(n));
    return [major, minor, patch];
};
const atLeast = (v: string, min: string): boolean => {
    const a = parts(v);
    const b = parts(min);
    for (const i of [0, 1, 2] as const) if (a[i] !== b[i]) return a[i] > b[i];
    return true;
};
const inRange = (v: string, lo: string, hi: string): boolean => atLeast(v, lo) && atLeast(hi, v);
const pkgJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies?: Record<string, string>;
    overrides?: Record<string, unknown>;
};

describe('the lockfile has no copy in the December 2026 advisory ranges', () => {
    it('tar is 8.2.1 or later wherever it is installed — and it IS installed', () => {
        const tar = installed('tar');
        expect(tar.length).toBeGreaterThan(0);
        expect(tar.filter((t) => !atLeast(t.version, '8.2.1'))).toEqual([]);
    });

    it('node-gyp is the tar-8 release (13.x), so its extract runs on the API it was written for', () => {
        const gyp = installed('node-gyp');
        expect(gyp.length).toBeGreaterThan(0);
        expect(gyp.filter((g) => !g.version.startsWith('13.'))).toEqual([]);
    });

    it('cross-spawn is 7.1.1 or later wherever it is installed', () => {
        const cs = installed('cross-spawn');
        expect(cs.length).toBeGreaterThan(0);
        expect(cs.filter((c) => !atLeast(c.version, '7.1.1'))).toEqual([]);
    });

    it('ws is 8.23.0 or later wherever it is installed, and package.json asks for no less', () => {
        const ws = installed('ws');
        expect(ws.length).toBeGreaterThan(0);
        expect(ws.filter((w) => !atLeast(w.version, '8.23.0'))).toEqual([]);
        expect(atLeast((pkgJson.dependencies?.ws ?? '').replace(/^\^/, ''), '8.23.0')).toBe(true);
    });

    it('no minimatch is in 7.4.0 - 11.0.24', () => {
        const mm = installed('minimatch');
        expect(mm.length).toBeGreaterThan(0);
        expect(mm.filter((m) => inRange(m.version, '7.4.0', '11.0.24'))).toEqual([]);
    });

    it('an old glob (<= 14.0.5) is reached ONLY from @electron/asar and rimraf, the two callback-API callers', () => {
        const old = installed('glob').filter((g) => !atLeast(g.version, '14.0.6'));
        const oldAt = new Set(old.map((g) => g.at));
        // A package resolves `glob` to the nearest node_modules/glob up its own path.
        const resolvesTo = (at: string): string => {
            let base = at;
            for (;;) {
                const candidate = `${base}/node_modules/glob`;
                if (lockPackages[candidate]) return candidate;
                const cut = base.lastIndexOf('/node_modules/');
                if (cut < 0) return lockPackages['node_modules/glob'] ? 'node_modules/glob' : '';
                base = base.slice(0, cut);
            }
        };
        const parentsOfOld = Object.entries(lockPackages)
            .filter(([at, p]) => at !== '' && ('glob' in (p.dependencies ?? {}) || 'glob' in (p.optionalDependencies ?? {})))
            .filter(([at]) => oldAt.has(resolvesTo(at)))
            .map(([at]) => at.slice(at.lastIndexOf('node_modules/') + 'node_modules/'.length))
            .sort();
        expect(parentsOfOld).toEqual(['@electron/asar', 'rimraf']);
    });

    it('the overrides that hold these are declared in package.json, so a fresh install resolves the same', () => {
        expect(pkgJson.overrides?.['minimatch@>=7.0.0 <11.0.25']).toBe('^11.0.25');
        expect(pkgJson.overrides?.['app-builder-lib']).toEqual({ tar: '^8.2.1' });
        expect(pkgJson.overrides?.['@electron/rebuild']).toEqual({ 'node-gyp': '^13.2.0' });
    });
});
