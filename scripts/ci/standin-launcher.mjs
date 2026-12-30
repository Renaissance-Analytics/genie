#!/usr/bin/env node
/**
 * A STAND-IN FOR A PUBLISHED LAUNCHER (Tynn #1532), in a test VM only. The published launcher rightly refuses packages that
 * Genie's release key did not sign, and a test run's are signed with a throwaway key. So the launcher's source, at the
 * commit its release was built from and unmodified, is built here to trust that key as well.
 *
 *   node scripts/ci/standin-launcher.mjs --commit <sha> --build <track build> --key <public key file> --out <program>
 *
 * It needs cargo on PATH (the rust step of the row), and is deleted with the VM. Never in a release job.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : ''; };
const [commit, build, key, out] = ['commit', 'build', 'key', 'out'].map(arg);
if (!/^[0-9a-f]{40}$/.test(commit) || !/^\d{4}\.\d{2}\.\d{2}-\d+$/.test(build) || !key || !out) { console.error('usage: standin-launcher.mjs --commit <sha> --build <track build> --key <file> --out <program>'); process.exit(2); }
if (process.env.GITHUB_ACTIONS || process.env.GENIE_RELEASE_JOB) { console.error('standin-launcher: not in a release job'); process.exit(2); }
const program = resolve(out);
if (existsSync(program)) { console.log(`--- the stand-in launcher is there: ${program}`); process.exit(0); }
const dir = dirname(program);
mkdirSync(dir, { recursive: true });
const must = (what, r) => { if (r.status !== 0) { console.error(`standin-launcher: ${what} failed (exit ${r.status}${r.error ? `, ${r.error.message}` : ''})\n${String(r.stderr ?? '').slice(-3_000)}`); process.exit(1); } };

const url = `https://github.com/Renaissance-Analytics/genie/archive/${commit}.tar.gz`;
const got = await fetch(url, { signal: AbortSignal.timeout(300_000) });
if (!got.ok) { console.error(`standin-launcher: ${url} answered ${got.status}`); process.exit(1); }
writeFileSync(join(dir, 'source.tar.gz'), Buffer.from(await got.arrayBuffer()));
// The launcher alone: what it is built from is under native/launcher, and the files it bundles from beside it. Windows' own
// tar, by its path: another one on PATH takes a drive letter for a machine's name.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'tar';
must('unpacking the source', spawnSync(tar, ['-xzf', 'source.tar.gz'], { cwd: dir, encoding: 'utf8', timeout: 300_000 }));
const src = join(dir, `genie-${commit}`, 'native', 'launcher');
must('cargo build', spawnSync('cargo', ['build', '--locked', '--release', '--bin', 'genie'], {
    cwd: src, encoding: 'utf8', timeout: 1_200_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GENIE_TRACK_BUILD: build, GENIE_MANIFEST_PUBLIC_KEYS: readFileSync(resolve(key), 'utf8').trim() },
}));
copyFileSync(join(src, 'target', 'release', process.platform === 'win32' ? 'genie.exe' : 'genie'), program);
console.log(`--- the STAND-IN launcher ${build}: source ${commit}, built to trust this run's throwaway key too: ${program}`);
