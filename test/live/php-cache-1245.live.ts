/**
 * PHP'S OWN CACHE FILES, FOR REAL (Tynn #1245). On a TEST VM only, never on the owner's desktop:
 *
 *   npx tsx scripts/fetch-caddy.ts; npx tsx test/live/php-cache-1245.live.ts [starts|all]
 *
 * PHP is installed by Genie's installer and served by Genie's real composition (pty engine, Caddy, four php-cgi workers).
 *
 *   starts   how long a pinned site takes to its first answer, its cache empty and its cache full. It also runs on a tree
 *            without the change, which is the control: the job compares the two. Printed as one line `STARTS {json}`.
 *   all      the same, and on Windows: A. the limit holds over restarts; B. a site under load answers every request while its
 *            cache is cleared again and again, a PHP that runs from the files alone too; C. an old cache of the size
 *            that was read (126,805 files in 57,600 folders) goes without holding the loop; D. Remove takes the cache.
 *
 * Exits 1 on any FAIL.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentPhpCatalog } from '../../src/core/php-releases.js';
import type { PhpPlatform } from '../../src/core/php-versions.js';
import { realFancyTermPort } from '../../src/main/fancy-term-port.js';
import { PhpReleaseFeed } from '../../src/main/php-release-feed.js';
import { httpFetchOver, installPhpVersion, managedPhp, nodePhpVersionsFs, phpVersionsRoot, refreshManagedIni, removePhpVersion, resolvePhpCgi } from '../../src/main/php-versions.js';
import { siteAnswers } from '../../src/main/port-probe.js';
import { execFileRunner } from '../../src/main/toolchain-runner.js';
import type { CommandRunner } from '../../src/main/toolchain-prober.js';
import { composeServices } from '../helpers/compose-alone.js';

const platform = process.platform as PhpPlatform;
const net = httpFetchOver(fetch);
const failures: string[] = [];
function check(ok: boolean, label: string, detail = ''): void {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const get = (port: number) => new Promise<{ status: number; body: string }>((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: '/', timeout: 60_000, agent: false }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', (e) => resolve({ status: 0, body: String(e) }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: 'timeout' }); });
    req.end();
});
const median = (of: readonly number[]): number => [...of].sort((a, b) => a - b)[Math.floor(of.length / 2)]!;
function tree(dir: string): { files: number; folders: number; bytes: number } {
    const sum = { files: 0, folders: 0, bytes: 0 };
    if (!existsSync(dir)) return sum;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { const in_ = tree(p); sum.files += in_.files; sum.folders += in_.folders + 1; sum.bytes += in_.bytes; } else {
            sum.files += 1;
            try { sum.bytes += statSync(p).size; } catch { /* deleted meanwhile */ }
        }
    }
    return sum;
}

/** An app of the size a framework loads: `n` classes, each in a file of its own. */
const CLASSES = 500;
function makeApp(dir: string, mark: string): void {
    mkdirSync(join(dir, 'public'), { recursive: true });
    mkdirSync(join(dir, 'src'), { recursive: true });
    for (let i = 0; i < CLASSES; i += 1) {
        const methods = Array.from({ length: 25 }, (_, m) => `    public function m${m}(array $in): array { $out = []; foreach ($in as $k => $v) { $out[$k . '${m}'] = is_int($v) ? $v + ${m} : trim((string) $v); } return $out; }`).join('\n');
        writeFileSync(join(dir, 'src', `C${i}.php`), `<?php\n// ${mark}\nclass C${i} {\n${methods}\n}\n`);
    }
    writeFileSync(join(dir, 'public', 'index.php'), `<?php\nfor ($i = 0; $i < ${CLASSES}; $i++) require __DIR__ . '/../src/C' . $i . '.php';\n$c = 'C' . (${CLASSES} - 1); $r = (new $c())->m3(['a' => 1]);\necho 'ok ${CLASSES} ', $r['a3'], ' ', getmypid();\n`);
}
const GOOD = new RegExp(`^ok ${CLASSES} 4 \\d+$`);

async function main(): Promise<void> {
    const all = process.argv[2] !== 'starts';
    const base = process.env['PHP_CACHE_BASE'] ?? mkdtempSync(join(tmpdir(), 'genie-1245-'));
    const toolchain = join(base, 'genie2-toolchain');
    const root = phpVersionsRoot(toolchain);
    const run: CommandRunner = (binary, args, options) => execFileRunner(binary, args, { timeoutMs: 45 * 60_000, ...(options?.env ? { env: options.env } : {}) });
    const ports = { platform, root, fs: nodePhpVersionsFs(), run, fetchBytes: net.bytes, fetchText: net.text, cpus: availableParallelism(), progress: () => {} } as Parameters<typeof installPhpVersion>[2];
    await new PhpReleaseFeed({ platform, fetchText: net.text, now: Date.now }).refresh();
    const version = currentPhpCatalog().lines.find((l) => l.line === '8.4')!.newest;
    const outcome = await installPhpVersion(version, true, ports);
    check(outcome.kind === 'installed' || outcome.kind === 'already-installed', `0. CONTROL: PHP ${version} installs through Genie`, JSON.stringify(outcome).slice(0, 300));
    const php = managedPhp(ports).find((m) => m.version === version);
    if (!php) return;
    refreshManagedIni(version, ports);
    const cache = /^opcache\.file_cache="([^"]+)"/m.exec(readFileSync(join(php.dir, 'php.ini'), 'utf8'))?.[1] ?? null;
    console.log(`    PHP ${version}; its cache: ${cache ?? '(none: only PHP on Windows keeps files)'}`);

    const ws = mkdtempSync(join(base, 'acme-'));
    writeFileSync(join(ws, 'project.json'), `${JSON.stringify({ name: 'acme', repos: [] }, null, 2)}\n`);
    const composed = await composeServices({
        userData: mkdtempSync(join(base, 'home-')), pty: realFancyTermPort(), v1Settings: () => null, frontDoorPort: 0,
        caddyBin: join(process.cwd(), 'build', 'runtime', platform === 'win32' ? 'caddy.exe' : 'caddy'),
        docker: async () => ({ stdout: '', exitCode: 0 }), portFree: async () => true,
        workspaces: () => [{ id: 'acme', path: ws }],
        siteProbe: (port, options) => siteAnswers(port, options),
        resolvePhpCgi: (pin) => resolvePhpCgi(pin, ports),
        preparePhpCgi: (pin) => refreshManagedIni(pin, ports),
    });
    let made = 0;
    const start = async (dir: string): Promise<{ id: string; port: number; ms: number }> => {
        const at = performance.now();
        made += 1;
        const site = composed.sites.create({ name: `shop${made}`, workspaceId: 'acme', repoPath: dir, serve: { mode: 'php', root: 'public', version } });
        for (;;) {
            const port = composed.sites.get(site.id)?.port;
            const answer = port ? await get(port) : { status: 0, body: '' };
            const ms = Math.round(performance.now() - at);
            if (answer.status === 200) { if (!GOOD.test(answer.body)) check(false, 'the app answers what it should', answer.body.slice(0, 200)); return { id: site.id, port: port!, ms }; }
            if (ms > 120_000) { check(false, 'a site answers within two minutes', `${answer.status} ${answer.body.slice(0, 200)}`); return { id: site.id, port: port ?? 0, ms }; }
            await sleep(50);
        }
    };
    const stop = async (id: string): Promise<void> => { composed.sites.remove(id); await sleep(2_500); };

    try {
        const app = join(ws, 'shop');
        makeApp(app, 'first');
        const cold: number[] = []; const warm: number[] = [];
        await stop((await start(app)).id); // the machine's first look at these programs is nobody's number
        for (let i = 0; i < 5; i += 1) {
            if (cache) { rmSync(cache, { recursive: true, force: true }); mkdirSync(cache, { recursive: true }); }
            const a = await start(app); cold.push(a.ms); await stop(a.id);
            const b = await start(app); warm.push(b.ms); await stop(b.id);
        }
        const written = cache ? tree(cache) : null;
        console.log(`STARTS ${JSON.stringify({ label: process.env['PHP_CACHE_LABEL'] ?? 'tree', platform, version, cold, warm, coldMedian: median(cold), warmMedian: median(warm), written })}`);
        if (platform === 'win32') check((written?.files ?? 0) >= CLASSES, 'CONTROL: PHP writes a file for every script it runs', JSON.stringify(written));
        else {
            check(cache === null, 'a PHP on Linux keeps no such files');
            check(!existsSync(join(toolchain, 'php-cache')), 'and Genie makes no folder for them');
        }
        if (!all || platform !== 'win32' || cache === null) return;

        const { PhpCacheKeeper } = await import('../../src/main/php-cache.js');
        const said: string[] = [];
        let worst = 0; let last = performance.now();
        const beat = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 20); last = now; }, 20);
        const LIMIT = { bytes: 1024 ** 3, entries: 1_500 };
        const keeper = new PhpCacheKeeper({ toolchainDir: toolchain, versions: () => managedPhp(ports).map((m) => m.version), limits: LIMIT, log: (l) => { said.push(l); } });
        check(cache === join(toolchain, 'php-cache', version), 'A0. the cache is beside the versions, not inside one', cache);

        console.log('A. eight restarts, each with an app of its own, a look after each');
        let most = 0;
        for (let i = 0; i < 8; i += 1) {
            const dir = join(ws, `app${i}`);
            makeApp(dir, `round ${i}`);
            const s = await start(dir);
            const t = tree(cache); most = Math.max(most, t.files + t.folders);
            await keeper.pass(); await keeper.idle();
            await stop(s.id);
        }
        const after = tree(cache);
        check(after.files + after.folders <= LIMIT.entries, 'A1. after eight restarts the cache is under its limit', JSON.stringify(after));
        check(most > LIMIT.entries, 'A2. CONTROL: it passed the limit between two looks', `${most}`);
        check(said.some((l) => l.includes('was cleared')), 'A3. and was cleared', said.join(' | ').slice(0, 400));
        // The looks above may have cleared the cache, so the ordinary copy is written here first, then the other beside it.
        const copyWith = (...own: string[]) => new Promise<string[]>((r) => {
            spawn(join(php.dir, 'php.exe'), ['-d', 'opcache.enable_cli=1', ...own, join(app, 'public', 'index.php')], { stdio: 'ignore', windowsHide: true })
                .on('exit', () => r(readdirSync(cache)));
        });
        const ordinary = await copyWith(), both = await copyWith('-d', 'opcache.cache_id=mine');
        check(ordinary.length === 1 && both.length === 2 && both.includes(ordinary[0]!), 'A4. CONTROL: a php with a cache_id of its own writes a second copy, below the same folder', `${ordinary.join(', ')} | ${both.join(', ')}`);

        console.log('B. cleared again and again under load, 60 s');
        const site = await start(app);
        const alone = spawn(join(php.dir, 'php.exe'), ['-d', 'opcache.enable_cli=1', '-d', 'opcache.file_cache_only=1', '-S', '127.0.0.1:18245', '-t', join(app, 'public')], { stdio: 'ignore', windowsHide: true });
        for (let i = 0; i < 100 && (await get(18245)).status !== 200; i += 1) await sleep(200);
        let live = true;
        const bad: string[] = [];
        const count: Record<number, number> = {};
        const pids = new Set<string>();
        const load = (port: number) => (async () => {
            while (live) {
                const a = await get(port);
                count[port] = (count[port] ?? 0) + 1;
                if (a.status !== 200 || !GOOD.test(a.body)) bad.push(`${port}: ${a.status} ${a.body.slice(0, 160)}`);
                else if (port === site.port) pids.add(a.body.split(' ')[3]!);
            }
        })();
        const loads = [load(site.port), load(site.port), load(site.port), load(site.port), load(18245)];
        const always = new PhpCacheKeeper({ toolchainDir: toolchain, versions: () => [version], limits: { bytes: 1, entries: 1 }, log: (l) => { said.push(l); } });
        said.length = 0; worst = 0;
        const until = Date.now() + 60_000;
        while (Date.now() < until) { await always.pass(); await sleep(400); }
        live = false;
        await Promise.all(loads); await always.idle();
        alone.kill();
        const cleared = said.filter((l) => l.includes('was cleared')).length;
        check(cleared >= 10, 'B1. CONTROL: the cache really was cleared under load, many times', `${cleared} times, held and left alone ${said.filter((l) => l.includes('was not cleared')).length} times`);
        check(bad.length === 0, 'B2. every request was answered, and right', `${JSON.stringify(count)} requests, ${bad.length} bad: ${bad.slice(0, 3).join(' | ')}`);
        check((count[site.port] ?? 0) > 100 && (count[18245] ?? 0) > 20, 'B3. CONTROL: both kinds of PHP were asked all the while', JSON.stringify(count));
        check(composed.sites.get(site.id)?.state === 'running', 'B4. the site still reads running', `${composed.sites.get(site.id)?.state}; answered by ${pids.size} workers`);
        console.log(`MEASURED longest hold of the loop while clearing under load: ${Math.round(worst)} ms`);
        await stop(site.id);

        console.log('C. an old cache inside the version folder, of the size that was read');
        const old = join(php.dir, 'opcache');
        const folders: string[] = [];
        for (let i = 0; i < 57_600; i += 1) { const d = join(old, `p${i % 40}`, `v${Math.floor(i / 40) % 40}`, `d${i}`); mkdirSync(d, { recursive: true }); folders.push(d); }
        for (let i = 0; i < 126_805; i += 1) writeFileSync(join(folders[i % folders.length]!, `s${i}.php.bin`), Buffer.alloc(6_000, i % 251));
        await sleep(3_000);
        worst = 0; last = performance.now();
        const at = performance.now();
        await keeper.pass();
        const gone = Math.round(performance.now() - at);
        await keeper.idle();
        const deleted = Math.round(performance.now() - at);
        await sleep(100);
        console.log(`MEASURED out of its place after ${gone} ms, its files deleted after ${deleted} ms, longest hold of the loop ${Math.round(worst)} ms`);
        check(existsSync(old) && readdirSync(old).length === 0, 'C1. it is empty, and its folder is there for a Genie from before');
        check(existsSync(join(php.dir, 'php-cgi.exe')), 'C2. the PHP itself was not touched');
        check(worst < 500, 'C3. the loop was never held for half a second', `${Math.round(worst)} ms`);
        check(!readdirSync(join(toolchain, 'php-cache')).some((n) => n.startsWith('.removing-')), 'C4. nothing of it is left on the disk');
        clearInterval(beat);

        console.log('D. Remove');
        const removed = removePhpVersion(version, [], { ...ports, dropCache: (v: string) => { keeper.drop(v); } });
        await keeper.idle();
        check(removed.kind === 'removed' && !existsSync(cache), 'D1. the cache goes with its version', JSON.stringify(removed));
    } finally {
        await composed.shutdown();
        console.log(`\n${failures.length === 0 ? 'ALL PASS' : `${failures.length} FAIL: ${failures.join('; ')}`}`);
    }
}

main().then(() => process.exit(failures.length === 0 ? 0 : 1), (error: unknown) => { console.error(error); process.exit(1); });
