import { createHash, randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import type { AccountsActResult } from '../core/account-settings.js';
import { CLOUD_PROGRAMS, CLOUD_TOOLS, isCloudTool, type CloudTool } from '../core/cloud-accounts.js';
import { compareVersions, parseVersionOutput, toolStatus, type RepairOutcome, type ToolStatus } from '../core/toolchain.js';
import { AWS_KEY, AWS_KEY_FINGERPRINT } from './aws-signing-key.js';
import type { CallContext } from '../core/remote-protocol.js';
import type { FeaturePorts } from './feature-ipc.js';
import type { LauncherToolchainFeatures } from './launcher-toolchain.js';
import { Soon } from './newest-soon.js';
import { pgpKey, signatureProblem, type PgpKey } from './pgp-signature.js';
import type { Fetched, PhpVersionsFs } from './php-versions.js';
import { refusalOf, type AuthenticodeAnswer } from './tailscale-cli.js';
import type { InstallOutcome } from './toolchain-ops.js';
import type { CommandRunner } from './toolchain-prober.js';

/**
 * THE AWS, GOOGLE AND AZURE PROGRAMS AN ACCOUNT'S SIGN-IN NEEDS (Tynn #752, #1460), installed by Genie for this person alone: no administrator, nothing of
 * the system's touched. Each comes from its vendor's own address, and nothing of it is unpacked or run before it is known to be the vendor's:
 *
 *   AWS, Linux: Amazon's PGP signature on the archive, by the key Genie brings.
 *   AWS, Windows: Amazon's installer for one person, on Windows' word that Amazon signed it.
 *   Google: the sha256 its own list of parts names for each, the list its own updater reads.
 *   Microsoft: the sha256 its release names for the file, and GitHub's for it, which must be the same. Both come from where the file does: a
 *     damaged or swapped download is found, a break-in at the vendor is not. Its archive for Linux has no Python in it; the one it was made
 *     for comes from Astral, by the sha256 in that release's list, is this program's alone, and is on nobody's PATH.
 *
 * The Toolchain has a row for one only from when Genie installed it, and its Update is this install again.
 */
export interface CloudProgramPorts {
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    /** Where they are kept, in Genie's Toolchain folder: short, for Google's file names are long and Windows' paths are not. */
    readonly root: string;
    readonly systemRoot: string;
    /** Windows: where Amazon's installer for one person puts it. */
    readonly localAppData?: string | undefined;
    readonly fs: PhpVersionsFs;
    readonly run: CommandRunner;
    readonly fetchBytes: (url: string) => Promise<Fetched<Uint8Array>>;
    readonly fetchText: (url: string) => Promise<Fetched<string>>;
    readonly unzip: (archive: string, into: string) => Promise<void>;
    /** Windows' own answer about a file's signature. */
    readonly signature: (file: string) => Promise<AuthenticodeAnswer>;
    readonly progress?: (step: string | null) => void;
    /** What is newest came after the page had stopped waiting for it: that row is read again. */
    readonly newestCame?: (tool: string) => void;
    /** Amazon's key, read when an archive of its is checked and never before: one that cannot be read refuses that archive, and no more. */
    readonly awsKey?: (() => PgpKey) | undefined;
}

/** The names Amazon's own guide says its installers are signed under. */
const AMAZON = ['Amazon Web Services, Inc.', 'Amazon.com Services LLC', 'Amazon.com, Inc.'] as const;
const AWS_AT = 'https://awscli.amazonaws.com';
const GOOGLE_AT = 'https://dl.google.com/dl/cloudsdk/channels/rapid';
const AZURE_NEWEST = 'https://api.github.com/repos/Azure/azure-cli/releases/latest';
const AZURE_AT = 'https://github.com/Azure/azure-cli/releases/download';
const PYTHON_AT = 'https://github.com/astral-sh/python-build-standalone/releases';
/** What Microsoft's libraries for Linux are linked with (2.94.1). An archive that needs a newer one does not run, and is then not installed. */
const AZURE_GLIBC = [2, 34] as const;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
/** msiexec: done, and done with a restart it did not make. */
const MSI_DONE = [0, 1641, 3010];
/** msiexec: a rule of this computer forbids it (Windows Server's own, or a company's). */
const MSI_FORBIDDEN = 1625;

/** Why it was not installed, in words that begin after "not installed:". */
class NotInstalled extends Error {}
/** Where a program is told which folder its settings are in. Amazon's writes nothing when it is asked for its version. */
const SETTINGS_IN: Partial<Record<CloudTool, string>> = { 'azure-cli': 'AZURE_CONFIG_DIR', gcloud: 'CLOUDSDK_CONFIG' };
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
/**
 * What is started on Linux for `az`: Microsoft's own starter, with the Python beside it. A person's Python settings are not for it, and it
 * loads nothing from the folder it is called in, which may be a repository with a file of a library's name.
 */
const azureStarter = (python: string): string => `#!/bin/sh
here=$(CDPATH= cd -P -- "$(dirname -- "$0")/.." && pwd) || exit 1
unset PYTHONHOME PYTHONSTARTUP
export PYTHONSAFEPATH=1 AZ_PYTHON="$here/python/bin/${python}"
exec "$here/azure/libexec/bin/az" "$@"
`;

interface GooglePart { readonly id: string; readonly source: string; readonly checksum: string }
type Done = Extract<InstallOutcome, { kind: 'installed' | 'not-installed' }>;

export class CloudPrograms {
    readonly #p: CloudProgramPorts;
    /** One of each at a time: a second press gets the first one's answer. */
    readonly #running = new Map<CloudTool, Promise<Done>>();
    /** The page waits a few seconds for what is newest, one tool as long as its vendor takes (Tynn #984). */
    readonly #news = new Soon<string>((tool) => this.#newest(tool as CloudTool), (tool) => this.#p.newestCame?.(tool));
    constructor(ports: CloudProgramPorts) { this.#p = ports; }

    /** How the one Genie installed is started, by the name the sign-in asks for; `null`: there is none. */
    own(binary: string): readonly string[] | null {
        const tool = (Object.keys(CLOUD_TOOLS) as CloudTool[]).find((t) => CLOUD_PROGRAMS[CLOUD_TOOLS[t].kind].binary === binary);
        const version = tool === undefined ? null : this.#kept(tool);
        if (tool === undefined || version === null) return null;
        const argv = this.#argv(tool, version);
        // A word that names no file is an argument.
        return argv.every((part) => !/[/\\]/.test(part) || this.#p.fs.exists(part)) ? argv : null;
    }

    /** Why Genie cannot install it on this machine; `null`: it can. */
    async notHere(tool: CloudTool): Promise<string | null> {
        const { platform, arch } = this.#p, { name } = CLOUD_TOOLS[tool];
        if (platform !== 'win32' && platform !== 'linux') return `Genie cannot install the ${name} on this system`;
        if (tool !== 'azure-cli') return null;
        if (arch !== 'x64' && arch !== 'arm64') return `Microsoft has no ${name} for this processor that Genie can install.`;
        if (platform === 'win32') return null;
        const said = await this.#p.run('getconf', ['GNU_LIBC_VERSION'], { timeoutMs: 10_000 }).then((r) => /^glibc (\d+)\.(\d+)/.exec(r.stdout), () => null);
        const [major, minor] = [Number(said?.[1] ?? 0), Number(said?.[2] ?? 0)], needs = `Microsoft’s ${name} for Linux needs glibc ${AZURE_GLIBC.join('.')} or newer`;
        if (said === null) return `${needs}, and Genie found none on this machine.`;
        return major > AZURE_GLIBC[0] || (major === AZURE_GLIBC[0] && minor >= AZURE_GLIBC[1]) ? null : `${needs}, and this machine has ${major}.${minor}.`;
    }

    /**
     * What an update replaced, or a cut-off install left, taken away: at the host's start, when nothing it started runs. An agent on Foundry
     * asks the `az` it was started with for as long as it runs, so no update takes that one away (Tynn #1460).
     */
    sweep(): void {
        const { fs, root } = this.#p;
        const replaced = (Object.keys(CLOUD_TOOLS) as CloudTool[]).flatMap((tool) => {
            const kept = this.#kept(tool);
            return kept === null ? [] : fs.list(root).filter((name) => name.startsWith(`${tool}-`) && name !== `${tool}-${kept}`);
        });
        for (const name of [...replaced, ...fs.list(root).filter((n) => n.startsWith('.new-'))]) this.#remove(join(root, name));
    }

    /** Its row; `null` for one Genie did not install. */
    async status(tool: CloudTool, newest = this.#news.fully): Promise<ToolStatus | null> {
        const kept = this.#kept(tool);
        if (kept === null) return null;
        const [installed, latest] = await Promise.all([this.#version(tool, kept), newest(tool)]);
        return toolStatus({ tool, installed, latest, source: latest === null ? null : CLOUD_TOOLS[tool].by });
    }

    async statuses(): Promise<ToolStatus[]> {
        return (await Promise.all((Object.keys(CLOUD_TOOLS) as CloudTool[]).map((tool) => this.status(tool, this.#news.soon)))).filter((s) => s !== null);
    }

    async install(tool: CloudTool, consent: boolean, progress?: (step: string | null) => void): Promise<InstallOutcome> {
        if (consent !== true) return { kind: 'refused', reason: `Genie installs nothing without your go-ahead; the ${CLOUD_TOOLS[tool].name} was not installed` };
        const flying = this.#running.get(tool);
        if (flying) return flying;
        const { platform } = this.#p, why = tool === 'azure-cli' || (platform !== 'win32' && platform !== 'linux') ? await this.notHere(tool) : null;
        if (why !== null) return { kind: 'refused', reason: why.replace(/[.]$/, '') };
        const other = this.#running.get(tool);
        if (other) return other;
        const run = this.#install(tool, (step) => { this.#p.progress?.(step); progress?.(step); }).finally(() => { this.#running.delete(tool); });
        this.#running.set(tool, run);
        return run;
    }

    /** The newest there is, in place of the one Genie put there; that one stays until the new one is known to run. */
    async update(tool: CloudTool, progress?: (step: string | null) => void): Promise<RepairOutcome | { readonly kind: 'refused'; readonly reason: string }> {
        const kept = this.#kept(tool), from = kept === null ? null : await this.#version(tool, kept);
        const done = await this.install(tool, true, progress);
        if (done.kind === 'refused') return { kind: 'refused', reason: done.reason };
        if (done.kind === 'installed' && done.version !== null) return from !== null && compareVersions(done.version, from) === 0 ? { kind: 'unchanged', installed: from, reason: `${from} is the newest there is` } : { kind: 'repaired', from, to: done.version };
        return { kind: 'unchanged', installed: from, reason: done.kind === 'not-installed' ? done.reason : 'nothing was changed' };
    }

    #note(tool: CloudTool): string { return join(this.#p.root, `${tool}.json`); }
    /** The version Genie put here last. */
    #kept(tool: CloudTool): string | null {
        try {
            const { version } = JSON.parse(this.#p.fs.readText?.(this.#note(tool)) ?? '') as { version?: unknown };
            return typeof version === 'string' && VERSION.test(version) ? version : null;
        } catch { return null; }
    }

    #dir(tool: CloudTool, version: string): string { return join(this.#p.root, `${tool}-${version}`); }
    #argv(tool: CloudTool, version: string): readonly string[] {
        const dir = this.#dir(tool, version), windows = this.#p.platform === 'win32';
        if (tool === 'aws-cli') return [windows ? join(this.#p.localAppData ?? '', 'Programs', 'Amazon', 'AWSCLIV2', 'aws.exe') : join(dir, 'aws', 'dist', 'aws')];
        if (tool === 'azure-cli') return windows ? [join(dir, 'python.exe'), '-IBm', 'azure.cli'] : [join(dir, 'bin', 'az')];
        // What its batch file does in the end, without cmd reading the arguments first.
        return windows ? [join(dir, 'platform', 'bundledpython', 'python.exe'), '-S', join(dir, 'lib', 'gcloud.py')] : [join(dir, 'bin', 'gcloud')];
    }

    /** Genie asks in a folder of its own: also for its version such a program writes in the folder of its settings, and the person's are not Genie's to change (Tynn #888). */
    async #version(tool: CloudTool, version: string): Promise<string | null> {
        const [program, ...first] = this.#argv(tool, version), at = SETTINGS_IN[tool], own = at === undefined ? {} : { env: { [at]: join(this.#p.root, `.check-${tool}`) } };
        // Its `--version` asks the network whether there is a newer one.
        if (tool === 'azure-cli') {
            try {
                const said = (JSON.parse((await this.#p.run(program!, [...first, 'version', '--output', 'json'], { ...own, timeoutMs: 180_000 })).stdout) as Record<string, unknown>)['azure-cli'];
                return typeof said === 'string' ? said : null;
            } catch { return null; }
        }
        try { return parseVersionOutput(tool, (await this.#p.run(program!, [...first, '--version'], { ...own, timeoutMs: 120_000 })).stdout); } catch { return null; }
    }

    async #newest(tool: CloudTool): Promise<string> { return tool === 'aws-cli' ? this.#newestAws() : tool === 'gcloud' ? (await this.#googleList()).version : (await this.#newestAzure()).version; }
    async #newestAws(): Promise<string> {
        const said = await this.#p.fetchText(`${AWS_AT}/v2/version.txt`);
        if (!said.ok) throw new NotInstalled(`Amazon could not be asked for the newest version (${said.error})`);
        const version = said.body.trim();
        if (!VERSION.test(version)) throw new NotInstalled('Amazon did not name a newest version');
        return version;
    }

    async #bytes(url: string, by: string): Promise<Uint8Array> {
        const got = await this.#p.fetchBytes(url);
        if (!got.ok) throw new NotInstalled(`${decodeURIComponent(url.split('/').at(-1)!)} could not be downloaded from ${by} (${got.error})`);
        return got.body;
    }

    async #install(tool: CloudTool, say: (step: string | null) => void): Promise<Done> {
        const { name } = CLOUD_TOOLS[tool], staging = join(this.#p.root, `.new-${randomUUID().slice(0, 8)}`);
        const before = this.#kept(tool);
        // What a cut-off install left; one that runs now has its own there.
        if (this.#running.size === 0) for (const name of this.#p.fs.list(this.#p.root)) if (name.startsWith('.new-')) this.#remove(join(this.#p.root, name));
        try {
            const version = tool === 'azure-cli' ? await this.#azure(staging, before, say) : tool === 'gcloud' ? await this.#google(staging, say) : this.#p.platform === 'win32' ? await this.#awsWindows(staging, say) : await this.#awsLinux(staging, say);
            say(`${name}: checking that it runs`);
            const runs = await this.#version(tool, version);
            if (runs !== version) {
                if (before !== version) this.#remove(this.#dir(tool, version));
                throw new NotInstalled(runs === null ? `the ${name} ${version} is there, but does not run` : `${version} was asked for, and what runs says ${runs}`);
            }
            this.#p.fs.writeText(this.#note(tool), JSON.stringify({ version }));
            // The one before it; one that still runs is taken away at the next update. An `az` may be an agent's: `sweep` takes that one.
            if (tool !== 'azure-cli') for (const old of this.#p.fs.list(this.#p.root)) if (old.startsWith(`${tool}-`) && join(this.#p.root, old) !== this.#dir(tool, version)) this.#remove(join(this.#p.root, old));
            return { kind: 'installed', version };
        } catch (error) {
            return { kind: 'not-installed', reason: error instanceof NotInstalled ? error.message : `the ${name} could not be put in place: ${words(error)}` };
        } finally { this.#remove(staging); say(null); }
    }
    #remove(path: string): void { try { if (this.#p.fs.exists(path)) this.#p.fs.removeTree(path); } catch { /* Something still runs from it. */ } }
    /** Unpacked beside, and only then where it is started from. */
    #put(tool: CloudTool, version: string, from: string): void {
        const dir = this.#dir(tool, version);
        if (this.#p.fs.exists(dir)) this.#p.fs.removeTree(dir);
        this.#p.fs.rename(from, dir);
    }

    #amazon(): PgpKey {
        try { return (this.#p.awsKey ?? (() => pgpKey(AWS_KEY, AWS_KEY_FINGERPRINT)))(); } catch (error) { throw new NotInstalled(`Amazon’s key could not be read, so what it signed cannot be checked: ${words(error)}`); }
    }

    async #awsLinux(staging: string, say: (step: string) => void): Promise<string> {
        const { fs, arch } = this.#p, version = await this.#newestAws();
        const file = `awscli-exe-linux-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-${version}.zip`;
        say(`AWS CLI ${version}: downloading from Amazon`);
        const [bytes, signature] = [await this.#bytes(`${AWS_AT}/${file}`, 'Amazon'), await this.#bytes(`${AWS_AT}/${file}.sig`, 'Amazon')];
        say(`AWS CLI ${version}: checking Amazon's signature`);
        const problem = signatureProblem(bytes, signature, this.#amazon());
        if (problem !== null) throw new NotInstalled(`${file} was not opened: ${problem}`);
        say(`AWS CLI ${version}: unpacking`);
        fs.mkdirp(join(staging, 'new'));
        fs.writeBytes(join(staging, file), bytes);
        await this.#p.unzip(join(staging, file), join(staging, 'new'));
        this.#put('aws-cli', version, join(staging, 'new'));
        return version;
    }

    async #awsWindows(staging: string, say: (step: string) => void): Promise<string> {
        const { fs, systemRoot, localAppData } = this.#p;
        if (!localAppData) throw new NotInstalled('Windows did not say where programs for you alone go');
        const version = await this.#newestAws(), file = `AWSCLIV2-User-${version}.msi`, installer = join(staging, file);
        say(`AWS CLI ${version}: downloading from Amazon`);
        const bytes = await this.#bytes(`${AWS_AT}/${file}`, 'Amazon');
        say(`AWS CLI ${version}: checking Amazon's signature`);
        fs.mkdirp(staging);
        fs.writeBytes(installer, bytes);
        // A check that cannot run is a refusal, never a pass.
        const refused = await this.#p.signature(installer).then((answer) => refusalOf(answer, AMAZON), () => 'its signature could not be checked');
        if (refused !== null) throw new NotInstalled(`Amazon's installer was not run: ${refused}`);
        say(`AWS CLI ${version}: installing for you`);
        const { exitCode } = await this.#p.run(join(systemRoot, 'System32', 'msiexec.exe'), ['/i', installer, '/qn', '/norestart']);
        if (exitCode === MSI_FORBIDDEN) throw new NotInstalled(`the rules of this computer do not let you install programs. Ask whoever manages it (Windows Installer code ${exitCode})`);
        if (!MSI_DONE.includes(exitCode)) throw new NotInstalled(`Amazon's installer stopped with code ${exitCode}`);
        return version;
    }

    /** The parts Google's own updater would take for this system, its Python among them. */
    async #googleList(): Promise<{ readonly version: string; readonly parts: readonly GooglePart[] }> {
        const said = await this.#p.fetchText(`${GOOGLE_AT}/components-2.json`);
        if (!said.ok) throw new NotInstalled(`Google could not be asked for the newest version (${said.error})`);
        type Part = { id?: unknown; dependencies?: unknown; platform?: { operating_systems?: unknown; architectures?: unknown }; data?: { source?: unknown; checksum?: unknown } };
        let list: { version?: unknown; components?: unknown };
        try { list = JSON.parse(said.body) as typeof list; } catch { list = {}; }
        const { version } = list, all = new Map((Array.isArray(list.components) ? list.components as Part[] : []).map((c) => [c.id, c] as const));
        if (typeof version !== 'string' || !VERSION.test(version) || !all.has('core')) throw new NotInstalled('Google did not name a newest version');
        // Windows on ARM runs the other one: Google has no Python for it.
        const here = { operating_systems: this.#p.platform === 'win32' ? 'WINDOWS' : 'LINUX', architectures: this.#p.platform === 'linux' && this.#p.arch === 'arm64' ? 'arm' : 'x86_64' };
        const fits = (c: Part) => (Object.keys(here) as (keyof typeof here)[]).every((k) => { const only = c.platform?.[k]; return !Array.isArray(only) || only.includes(here[k]); });
        const parts: GooglePart[] = [], seen = new Set<unknown>();
        const take = (id: unknown): void => {
            const c = all.get(id);
            if (seen.has(id) || c === undefined || !fits(c)) return;
            seen.add(id);
            for (const other of Array.isArray(c.dependencies) ? c.dependencies as unknown[] : []) take(other);
            // One without a file stands for the others it names.
            if (c.data === undefined) return;
            const { source, checksum } = c.data;
            if (typeof source !== 'string' || !/^components\/[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/.test(source) || typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) throw new NotInstalled(`Google's list does not say where its part ${String(id)} is, or what it must be`);
            parts.push({ id: String(id), source, checksum });
        };
        take('core');
        return { version, parts };
    }

    async #google(staging: string, say: (step: string) => void): Promise<string> {
        const { fs, platform, systemRoot } = this.#p, { version, parts } = await this.#googleList(), got: Array<{ file: string; bytes: Uint8Array }> = [];
        for (const [i, { source, checksum }] of parts.entries()) {
            say(`Google Cloud CLI ${version}: downloading from Google, part ${i + 1} of ${parts.length}`);
            const bytes = await this.#bytes(`${GOOGLE_AT}/${source}`, 'Google'), file = source.split('/').at(-1)!;
            if (sha256(bytes) !== checksum) throw new NotInstalled(`${file} does not match the sha256 Google publishes, so nothing of it was opened`);
            got.push({ file, bytes });
        }
        say(`Google Cloud CLI ${version}: unpacking`);
        fs.mkdirp(join(staging, 'new'));
        const tar = platform === 'win32' ? join(systemRoot, 'System32', 'tar.exe') : 'tar';
        for (const { file, bytes } of got) {
            fs.writeBytes(join(staging, file), bytes);
            const { exitCode } = await this.#p.run(tar, ['-xzf', join(staging, file), '-C', join(staging, 'new')]);
            if (exitCode !== 0) throw new NotInstalled(`${file} could not be unpacked (code ${exitCode})`);
        }
        this.#put('gcloud', version, join(staging, 'new'));
        return version;
    }

    /** Microsoft's newest release: its version, and the sum of its file for this system. */
    async #newestAzure(): Promise<{ readonly version: string; readonly file: string; readonly checksum: string }> {
        const said = await this.#p.fetchText(AZURE_NEWEST);
        if (!said.ok) throw new NotInstalled(`Microsoft’s releases could not be asked for the newest version (${said.error})`);
        let release: { tag_name?: unknown; body?: unknown; assets?: unknown };
        try { release = JSON.parse(said.body) as typeof release; } catch { release = {}; }
        const version = typeof release.tag_name === 'string' ? /^azure-cli-(.+)$/.exec(release.tag_name)?.[1] : undefined;
        if (version === undefined || !VERSION.test(version)) throw new NotInstalled('Microsoft did not name a newest version');
        const { platform, arch } = this.#p, file = `azure-cli-${version}-${platform === 'win32' ? 'x64.zip' : `linux-${arch === 'arm64' ? 'arm64' : 'x86_64'}.tar.gz`}`;
        const asset = (Array.isArray(release.assets) ? release.assets as Array<{ name?: unknown; digest?: unknown }> : []).find((a) => a.name === file);
        if (asset === undefined) throw new NotInstalled(`Microsoft’s newest version, ${version}, has no file for this system`);
        const theirs = /^([0-9a-f]{64}) /.exec(String(release.body).split(/\r?\n/).find((line) => line.endsWith(` ${file}`)) ?? '')?.[1];
        const github = typeof asset.digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(asset.digest)?.[1] : undefined, checksum = theirs ?? github;
        if (checksum === undefined) throw new NotInstalled(`no sha256 is published for ${file}, so it cannot be checked`);
        if (github !== undefined && github !== checksum) throw new NotInstalled(`Microsoft and GitHub do not name the same sha256 for ${file}`);
        return { version, file, checksum };
    }

    /** The newest ready-made Python of that line for this Linux, from Astral's newest release. */
    async #pythonFor(line: string): Promise<{ readonly version: string; readonly url: string; readonly file: string; readonly checksum: string }> {
        const said = await this.#p.fetchText(`${PYTHON_AT}/latest/download/SHA256SUMS`);
        if (!said.ok) throw new NotInstalled(`Astral could not be asked for Python ${line} (${said.error})`);
        const arch = this.#p.arch === 'arm64' ? 'aarch64' : 'x86_64';
        const found = said.body.split(/\r?\n/).flatMap((row) => {
            const [, checksum, file, version, tag, on] = /^([0-9a-f]{64}) [ *](cpython-(\d+\.\d+\.\d+)\+(\d{8})-([a-z0-9_]+)-unknown-linux-gnu-install_only_stripped\.tar\.gz)$/.exec(row) ?? [];
            return checksum && file && version && tag && on === arch && version.startsWith(`${line}.`) ? [{ version, file, checksum, url: `${PYTHON_AT}/download/${tag}/${encodeURIComponent(file)}` }] : [];
        }).sort((a, b) => compareVersions(b.version, a.version))[0];
        if (found === undefined) throw new NotInstalled(`Microsoft’s program needs Python ${line}, and there is no ready-made one for this machine`);
        return found;
    }

    async #azure(staging: string, before: string | null, say: (step: string) => void): Promise<string> {
        const { fs } = this.#p, { version, file, checksum } = await this.#newestAzure();
        // The newest is there and runs: somebody may be using it.
        if (before === version && await this.#version('azure-cli', version) === version) return version;
        const checked = async (url: string, name: string, by: string, sum: string): Promise<string> => {
            const bytes = await this.#bytes(url, by);
            if (sha256(bytes) !== sum) throw new NotInstalled(`${name} does not match the sha256 ${by} publishes, so it was not opened`);
            fs.mkdirp(staging);
            fs.writeBytes(join(staging, name), bytes);
            return join(staging, name);
        };
        say(`Azure CLI ${version}: downloading from Microsoft`);
        const archive = await checked(`${AZURE_AT}/azure-cli-${version}/${file}`, file, 'Microsoft', checksum), into = join(staging, 'new');
        say(`Azure CLI ${version}: unpacking`);
        if (this.#p.platform === 'win32') {
            fs.mkdirp(into);
            await this.#p.unzip(archive, into);
        } else {
            await this.#untar(archive, join(into, 'azure'));
            const lines = fs.list(join(into, 'azure', 'libexec', 'lib')).flatMap((name) => /^python(\d+\.\d+)$/.exec(name)?.[1] ?? []);
            if (lines.length !== 1) throw new NotInstalled('Microsoft’s archive does not say which Python it was made for');
            const python = await this.#pythonFor(lines[0]!);
            say(`Azure CLI ${version}: downloading its Python from Astral`);
            await this.#untar(await checked(python.url, python.file, 'Astral', python.checksum), into);
            fs.mkdirp(join(into, 'bin'));
            fs.writeText(join(into, 'bin', 'az'), azureStarter(`python${lines[0]!}`));
            await this.#p.run('chmod', ['755', join(into, 'bin', 'az')]);
        }
        this.#put('azure-cli', version, into);
        return version;
    }

    async #untar(archive: string, into: string): Promise<void> {
        this.#p.fs.mkdirp(into);
        const { exitCode } = await this.#p.run('tar', ['-xzf', archive, '--no-same-owner', '-C', into]);
        if (exitCode !== 0) throw new NotInstalled(`${basename(archive)} could not be unpacked (code ${exitCode})`);
    }
}

/** The accounts asking the Toolchain: this machine's own, never a window, as its launcher does. */
const ACCOUNTS_CONTEXT: CallContext = Object.freeze({ connectionId: 'genie-accounts', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'Genie’s accounts' });
/** The Toolchain's own Install, pressed at an account; what it refused is said there too. */
export async function installThroughToolchain(features: Pick<LauncherToolchainFeatures, 'act'> | null, tool: CloudTool): Promise<AccountsActResult> {
    if (!features) return { ok: false, reason: 'The Toolchain is not ready on this machine yet. Try again in a moment.' };
    const { toolchain } = await features.act({ kind: 'toolchain.install', tool, consent: true }, ACCOUNTS_CONTEXT);
    const refused = toolchain?.refusals?.find((r) => r.tool === tool && r.version === undefined);
    return refused ? { ok: false, reason: `The ${CLOUD_TOOLS[tool].name} was not installed: ${refused.reason}.` } : { ok: true };
}

type Toolchain = NonNullable<FeaturePorts['toolchain']>;
/** The Toolchain with these three in it: the same Install, Update, check and row as every other tool has. */
export function withCloudPrograms(toolchain: Toolchain, programs: CloudPrograms): Toolchain {
    const { install, probeTool, preview } = toolchain;
    return {
        ...toolchain,
        probe: async () => { const [rows, own] = await Promise.all([toolchain.probe(), programs.statuses()]); return [...rows, ...own]; },
        ...(probeTool ? { probeTool: async (tool: string) => {
            if (!isCloudTool(tool)) return probeTool(tool);
            const row = await programs.status(tool);
            if (row === null) throw new Error('Genie did not install this tool');
            return row;
        } } : {}),
        ...(install ? { install: (...asked: Parameters<typeof install>) => (isCloudTool(asked[0]) ? programs.install(asked[0], asked[1]) : install(...asked)) } : {}),
        update: (...asked: Parameters<Toolchain['update']>) => (isCloudTool(asked[0]) ? programs.update(asked[0], asked[2]) : toolchain.update(...asked)),
        ...(preview ? { preview: async (tool: string) => (isCloudTool(tool) ? { label: `${CLOUD_TOOLS[tool].by}'s own, only for you`, elevated: false } : preview(tool)) } : {}),
    };
}
