import { renameOver } from '../core/atomic-rename.js';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, rename, rm, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { HelperLost, WindowsHelper, type HelperChild, type WindowsHelperOptions } from './windows-helper.js';

const run = promisify(execFile);
const REFUSED = 'Private Tynn credential permissions could not be secured.';
// Healthy cold Windows calls reached9.84s; leave bounded headroom for slow PowerShell startup/disk access.
const NATIVE_ACL_TIMEOUT_MS = 60_000;
let failureLog: ((line: string) => void) | undefined;

/** The composition root supplies its existing rotating log; credential paths never choose a log destination. */
export function setPrivateCredentialFailureLog(log: (line: string) => void): () => void {
    const previous = failureLog;
    failureLog = log;
    return () => { if (failureLog === log) failureLog = previous; };
}

function recordNativeFailure(error: unknown, began: number): void {
    try {
        const native = error as { code?: unknown; errno?: unknown; killed?: unknown; signal?: unknown } | null;
        const code = typeof native?.code === 'number' && Number.isInteger(native.code) ? native.code
            : typeof native?.code === 'string' && /^E[A-Z0-9_]{1,63}$/.test(native.code) ? native.code : null;
        const errno = typeof native?.errno === 'number' && Number.isInteger(native.errno) ? native.errno : null;
        const signal = typeof native?.signal === 'string' && /^SIG[A-Z]{1,12}$/.test(native.signal) ? native.signal : null;
        const killed = native?.killed === true;
        const elapsedMs = Math.max(0, Math.round(performance.now() - began));
        // Node does not expose a distinct timeout errno. Preserve the observed termination signature,
        // rather than claiming that a generic refusal identifies a historical failure's cause.
        const reason = code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output-limit'
            : killed ? (code === null && signal === 'SIGTERM' && elapsedMs >= NATIVE_ACL_TIMEOUT_MS ? 'terminated-after-deadline' : 'terminated')
                : typeof code === 'number' ? 'process-exit' : code ? 'spawn-error' : 'unknown';
        const diagnostic = { operation: 'restrict-private-credential-acl', elapsedMs, timeoutMs: NATIVE_ACL_TIMEOUT_MS, reason, code, errno, killed, signal };
        // Never log the native Error: it carries encoded commands, paths, stdout and stderr.
        try { console.warn('PRIVATE_CREDENTIAL_ACL_FAILURE', diagnostic); } catch { /* Diagnostic sinks cannot change refusal/cleanup. */ }
        try { failureLog?.(`PRIVATE_CREDENTIAL_ACL_FAILURE ${JSON.stringify(diagnostic)}`); } catch { /* Keep the original refusal. */ }
    } catch { /* Even malformed diagnostic metadata cannot replace the storage refusal. */ }
}

type Target = { path: string; directory: boolean };
class SharedCredentialDirectoryError extends Error {
    constructor() { super('Private Tynn credential directory contains unrelated entries; refusing to change its permissions.'); }
}

export function temporaryCredentialName(name: string, fileName: string): boolean {
    const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
    const candidate = normalize(name);
    const prefix = `${normalize(fileName)}.`;
    return candidate.startsWith(prefix) && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i.test(candidate.slice(prefix.length));
}

/** The file a name is a staged copy of (`x.json` for `x.json.<uuid>.tmp`), or `null`: the names this writer gives, and no other. */
export function stagedCopyOf(name: string): string | null {
    return /^(.+)\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i.exec(name)?.[1] ?? null;
}

/**
 * STAGED COPIES WHOSE WRITE IS KNOWN TO BE OVER (Tynn #1338): the only ones that are ever cleared. Known, never guessed from a
 * file's age: the host that holds this user's endpoint names those a Genie before it left (ended-writes.ts), and a write of
 * this process names its own when it could not remove it. Any other is taken for one that is being written.
 */
const ended = new Set<string>();
const endedKey = (path: string): string => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
export function writesEnded(copies: readonly string[]): void { for (const path of copies) ended.add(endedKey(path)); }

async function assertPrivateDirectory(directory: string, file: string): Promise<void> {
    const normalize = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name;
    const own = normalize(basename(file));
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const name = normalize(entry.name);
        const temporary = temporaryCredentialName(entry.name, basename(file));
        if (!entry.isFile() || (name !== own && !temporary)) throw new SharedCredentialDirectoryError();
    }
}

async function inspect(target: Target) {
    try {
        const entry = await lstat(target.path);
        if (entry.isSymbolicLink() || (target.directory ? !entry.isDirectory() : !entry.isFile())) throw new Error(REFUSED);
        return entry;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

/**
 * THE OWNER-ONLY READ-BACK: the ACL is protected, owned by this user, and holds one rule, this user's full control, not inherited. `$actual`, `$sid`,
 * `$path` and `$inheritance` are set before it. One text, used where an ACL is set (below) and where one is only read (isOwnerOnlyFile).
 */
const OWNER_ONLY_READ_BACK = `        $rules=@($actual.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
        if (-not $actual.AreAccessRulesProtected -or $actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or $rules.Count -ne 1) { throw 'Unsafe ACL' }
        $rule=$rules[0]
        if ($rule.IsInherited -or $rule.IdentityReference.Value -ne $sid.Value -or $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or $rule.InheritanceFlags -ne $inheritance -or $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) { throw 'Unsafe rule' }
        if (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point' }`;

const inScript = (path: string): string => `[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(path, 'utf16le').toString('base64')}'))`;
/** `given`: the paths are the script's `$given`, in this order, and not in its text, which then stays the same (windows-helper.ts). */
function windowsAcl(targets: readonly Target[], given = false): string {
    // A fresh protected DACL replaces explicit foreign grants as well as inherited ones.
    // Never /reset an existing credential directory: that would temporarily restore parent grants.
    // The owner is named only where it is not this user, by SID, or cannot be read: naming one takes a right of its own, which not every folder gives. The read-back asks for this user either way.
    const paths = targets.map((target, at) => `@{Path=${given ? `$given[${at}]` : inScript(target.path)};Directory=$${target.directory}}`).join(',');
    return `
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    foreach($target in @(${paths})) {
        $path=$target.Path
        $attributes=[IO.File]::GetAttributes($path)
        if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point' }
        if ((($attributes -band [IO.FileAttributes]::Directory) -ne 0) -ne $target.Directory) { throw 'Wrong kind' }
        $inheritance=[Security.AccessControl.InheritanceFlags]::None
        if ($target.Directory) {
            $acl=[Security.AccessControl.DirectorySecurity]::new()
            $inheritance=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
        } else { $acl=[Security.AccessControl.FileSecurity]::new() }
        $mine=$false
        try { $mine=$(if ($target.Directory) { [IO.Directory]::GetAccessControl($path,'Owner') } else { [IO.File]::GetAccessControl($path,'Owner') }).GetOwner([Security.Principal.SecurityIdentifier]).Value -eq $sid.Value } catch { $mine=$false }
        $acl.SetAccessRuleProtection($true,$false)
        if (-not $mine) { $acl.SetOwner($sid) }
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,$inheritance,[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow))
        if ($target.Directory) {
            [IO.Directory]::SetAccessControl($path,$acl)
            $actual=[IO.Directory]::GetAccessControl($path)
        } else {
            [IO.File]::SetAccessControl($path,$acl)
            $actual=[IO.File]::GetAccessControl($path)
        }
${OWNER_ONLY_READ_BACK}
    }
`;
}

/**
 * The read-back alone, on one file: nothing is set. It answers in words on its output, so a file that is not owner-only is a no and never a failed script (which
 * would read as an ACL failure). A link, a directory or a file not there is a no.
 */
const OWNER_ONLY = 'OWNER_ONLY', NOT_OWNER_ONLY = 'NOT_OWNER_ONLY';
const WINDOWS_OWNER_ONLY_CHECK = `
    try {
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $path=$given[0]
    $attributes=[IO.File]::GetAttributes($path)
    if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point' }
    if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { throw 'Wrong kind' }
    $inheritance=[Security.AccessControl.InheritanceFlags]::None
    $actual=[IO.File]::GetAccessControl($path)
${OWNER_ONLY_READ_BACK}
    '${OWNER_ONLY}'
    } catch { '${NOT_OWNER_ONLY}' }
`;

/**
 * WHAT ENDED WRITES LEFT, REMOVED (`ended` above), once the folder is its owner's only: each a plain file and no link, this account's, and with nobody writing it, seen on the opened file itself,
 * which is held open from then on so that nobody can begin to. Only when that is so of all of them are they removed, and none is ever read. An owner is this user, or what Windows makes the owner of
 * the files this very process creates (Administrators, when it runs elevated).
 */
function windowsClear(copies: readonly string[]): string {
    const paths = copies.map((path) => `[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(path, 'utf16le').toString('base64')}'))`).join(',');
    return `
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    $owners=@($identity.User.Value,$identity.Owner.Value)
    $held=@()
    try {
        foreach($path in @(${paths})) {
            if (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]'ReparsePoint,Directory') -ne 0) { throw 'Not a plain file' }
            $stream=[IO.FileStream]::new($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]'Read,Delete')
            $held+=$stream
            if ($owners -notcontains $stream.GetAccessControl().GetOwner([Security.Principal.SecurityIdentifier]).Value) { throw 'Another account' }
            if (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point' }
        }
        foreach($stream in $held) { [IO.File]::Delete($stream.Name) }
    } finally { foreach($stream in $held) { $stream.Dispose() } }
`;
}

/** The folder first when something is to be cleared in it: from then on nobody else can put anything in its place. */
const windowsPrepare = (targets: readonly Target[], copies: readonly string[]): string =>
    copies.length === 0 ? windowsAcl(targets) : `${windowsAcl(targets.filter((target) => target.directory))}${windowsClear(copies)}${windowsAcl(targets)}`;

/** The same by lstat. A copy that stays stops nothing here, so one that is not a plain file of this account with one name is left where it is. */
async function clearEnded(copies: readonly string[]): Promise<void> {
    for (const path of copies) {
        try {
            const entry = await lstat(path);
            if (entry.isFile() && entry.nlink === 1 && entry.uid === process.getuid?.()) await unlink(path);
        } catch { /* It stays, or somebody took it away. */ }
    }
}

function windowsScript(body: string): string {
    return `$ErrorActionPreference='Stop'\ntry {\n${body}\nexit 0\n} catch { exit 1 }`;
}

interface NativeAcl {
    readonly child: ChildProcess;
    readonly completed: Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;
}

/**
 * THE HELPER (windows-helper.ts): the same script, the same read-back, with no launch. One per process, started on first need, and never on Electron main, which keeps a launch per write: main never
 * holds a process of its own for this, and a window with a host writes none of these. `undefined` is that default, a test can name its own, and `null` is a launch per write, which is what the
 * launch-count test's fault injection drives.
 */
let helper: WindowsHelper | null | undefined;
export function useAclHelper(chosen: WindowsHelper | null | undefined): void { helper = chosen; }
export function windowsHelper(options: Partial<Pick<WindowsHelperOptions, 'deadlineMs' | 'log'>> & { onStart?: (pid: number | null) => void } = {}): WindowsHelper {
    return new WindowsHelper({
        ...options,
        // Its reasons are a host's log line: paths and secrets never reach these words.
        log: options.log ?? ((line) => sayDiagnostic(line)),
        spawn: (file, args, env) => {
            const child = spawn(file, [...args], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
            try { options.onStart?.(child.pid ?? null); } catch { /* An observer cannot change private verification. */ }
            // Idle, it must not hold its owner open. While a request runs, the helper refs it again.
            child.unref();
            for (const pipe of [child.stdin, child.stdout] as Array<{ unref?: () => void } | null>) pipe?.unref?.();
            return child as unknown as HelperChild;
        },
    });
}
export function sharedWindowsHelper(): WindowsHelper | null {
    if (helper === undefined) helper = (process as { type?: string }).type === 'browser' ? null : windowsHelper();
    return helper;
}
// Its own clock, held from load: these timings must not take readings from anything a failure's diagnostic reads.
const timingClock = performance.now.bind(performance);
const SLOW_WRITE_MS = 5_000;
const HELD_THREAD_MS = 1_000;
/** A write a person would feel, said with which way it went. No path and no value. A window's or a host's stderr is its log. */
export function slowWriteLine(ms: number, way: string, why: string | null): string | null {
    return ms < SLOW_WRITE_MS ? null : `PRIVATE_FILE_SLOW_WRITE ${Math.round(ms)} ms through the ${way}${why ? `: ${why}` : ''}`;
}
const sayDiagnostic = (line: string | null): void => { if (line === null) return; try { console.error(line); failureLog?.(line); } catch { /* A diagnostic cannot change a write. */ } };

/** This attempt's: whether to skip the helper, and whether the helper was lost under it. */
const attempt = new AsyncLocalStorage<{ oneShot: boolean; lost: boolean; why?: string | null }>();

/**
 * THE VERIFICATION IS NEVER SKIPPED. A helper dead, hung or unstartable loses its request, and the whole attempt runs again by a launch, with the same script and the same read-back. A script that
 * refused is a refusal, and is not tried again: that is the answer, not a failure to get one. If the launch fails too, so does the write.
 */
async function withHelperOrALaunch<T>(work: () => Promise<T>): Promise<T> {
    const state: { oneShot: boolean; lost: boolean; why?: string | null } = { oneShot: false, lost: false };
    const began = timingClock();
    const way = () => (process.platform === 'win32' && sharedWindowsHelper() ? 'helper' : 'launch');
    try {
        const done = await attempt.run(state, work);
        sayDiagnostic(slowWriteLine(timingClock() - began, way(), null));
        return done;
    } catch (error) {
        if (!state.lost) { sayDiagnostic(slowWriteLine(timingClock() - began, way(), 'refused')); throw error; }
        try {
            return await attempt.run({ oneShot: true, lost: false }, work);
        } finally {
            sayDiagnostic(slowWriteLine(timingClock() - began, 'helper, then a launch', state.why ?? null));
        }
    }
}

function startWindowsAcl(body: string, given: readonly string[] = []): NativeAcl {
    const state = attempt.getStore();
    const through = state?.oneShot ? null : sharedWindowsHelper();
    if (through) {
        const began = performance.now();
        const request = through.run(body, given);
        return {
            child: { stdin: request.stdin, stdout: request.stdout, kill: () => request.kill() } as unknown as ChildProcess,
            completed: request.completed.catch((error: unknown) => {
                if (error instanceof HelperLost) { if (state) { state.lost = true; state.why = error.message; } }
                else recordNativeFailure(error, began);
                throw new Error(REFUSED);
            }),
        };
    }
    // A launch pays for its script anyway, and whoever traces one reads the path in it (scripts/artboard-main-trace.mjs).
    const script = windowsScript(body.replace(/\$given\[(\d+)\]/g, (_, at) => inScript(given[Number(at)]!)));
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PSMODULEPATH') delete env[key];
    const began = performance.now();
    try {
        const held = timingClock();
        const work = run(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
        ], { env, windowsHide: true, timeout: NATIVE_ACL_TIMEOUT_MS, maxBuffer: 65_536 });
        // CreateProcess runs on this thread, and no timer can fire while it does.
        if (timingClock() - held >= HELD_THREAD_MS) sayDiagnostic(`PRIVATE_FILE_LAUNCH starting it held this thread ${Math.round(timingClock() - held)} ms`);
        return { child: work.child, completed: work.catch((error: unknown) => {
            recordNativeFailure(error, began);
            throw new Error(REFUSED);
        }) };
    } catch (error) {
        recordNativeFailure(error, began);
        throw new Error(REFUSED);
    }
}

async function restrict(targets: readonly Target[]): Promise<void> {
    if (process.platform !== 'win32') {
        for (const target of targets) {
            const mode = target.directory ? 0o700 : 0o600;
            await chmod(target.path, mode);
            const entry = await inspect(target);
            if (!entry || (entry.mode & 0o777) !== mode || entry.uid !== process.getuid?.()) throw new Error(REFUSED);
        }
        return;
    }
    await startWindowsAcl(windowsAcl(targets, true), targets.map((target) => target.path)).completed;
}

const PREPARED = 'PRIVATE_CREDENTIAL_PREPARED\n';
const VERIFIED = 'PRIVATE_CREDENTIAL_VERIFIED:';
const STAGED = 'PRIVATE_CREDENTIAL_STAGED';

/** Keep the native verifier alive across Node's exclusive staging, without sending it credential bytes. */
async function restrictStagedWrite(targets: readonly Target[], copies: readonly string[], temp: string, stage: () => Promise<void>, cleanup: () => Promise<void>): Promise<void> {
    const native = startWindowsAcl(`
        $pipe=[Console]::OpenStandardOutput()
        function Send-PrivateSignal([string]$message) {
            $bytes=[Text.Encoding]::UTF8.GetBytes($message+[Environment]::NewLine)
            $pipe.Write($bytes,0,$bytes.Length)
            $pipe.Flush()
        }
        ${windowsPrepare(targets, copies)}
        Send-PrivateSignal 'PRIVATE_CREDENTIAL_PREPARED'
        $reader=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.UTF8Encoding]::new($false,$true))
        try {
            if ($reader.ReadLine() -cnotmatch '^${STAGED}:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$') { throw 'Staging refused' }
            $stageId=$Matches[1]
            ${windowsAcl([{ path: temp, directory: false }])}
            Send-PrivateSignal ('PRIVATE_CREDENTIAL_VERIFIED:'+$stageId)
        } finally { $reader.Dispose() }
    `);
    const input = native.child.stdin;
    const output = native.child.stdout;
    const stop = () => { try { native.child.kill(); } catch { /* The bounded native call still owns its deadline. */ } };
    if (!input || !output) {
        stop();
        await native.completed.catch(() => {});
        throw new Error(REFUSED);
    }
    let received = '';
    let exited = false;
    let staged = false;
    let verification = '';
    let refused = false;
    let prepared!: () => void;
    let rejectPreparation!: (error: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => { prepared = resolve; rejectPreparation = reject; });
    const refuse = () => { refused = true; rejectPreparation(new Error(REFUSED)); stop(); };
    const onOutput = (chunk: Buffer | string) => {
        received += chunk.toString();
        const text = received.replace(/\r/g, '');
        if (!(PREPARED + verification).startsWith(text) || (!staged && text.length > PREPARED.length)) { refuse(); return; }
        if (text === PREPARED) prepared();
    };
    // Observe termination immediately, including a successful exit that never acknowledged preparation.
    void native.completed.then(() => { exited = true; rejectPreparation(new Error(REFUSED)); }, (error: unknown) => {
        exited = true; rejectPreparation(error);
    });
    try {
        output.on('data', onOutput);
        input.on('error', refuse);
        await ready;
        if (exited || refused) throw new Error(REFUSED);
        await stage();
        if (exited || refused) throw new Error(REFUSED);
        // A delayed, premature verification cannot know a challenge created only after staging completed.
        const challenge = randomUUID();
        verification = `${VERIFIED}${challenge}\n`;
        staged = true;
        input.end(`${STAGED}:${challenge}\n`);
        const result = await native.completed;
        if (refused || result.stdout.toString().replace(/\r/g, '') !== PREPARED + verification) throw new Error(REFUSED);
    } catch {
        stop();
        try { input?.destroy(); } catch { /* Preserve refusal and wait for this child to finish. */ }
        await native.completed.catch(() => {});
        await cleanup();
        throw new Error(REFUSED);
    } finally {
        output?.off('data', onOutput);
        input?.off('error', refuse);
    }
}

async function preparePrivateStorage(file: string, staged?: { temp: string; write: () => Promise<void>; cleanup: () => Promise<void> }): Promise<void> {
    const path = resolve(file);
    const directory = { path: dirname(path), directory: true };
    let created = false;
    try {
        if (!await inspect(directory)) created = (await mkdir(directory.path, { recursive: true, mode: 0o700 })) !== undefined;
        if (!await inspect(directory)) throw new Error(REFUSED);
        const target = { path, directory: false };
        const existing = await inspect(target);
        // A previous process may have died before it could verify or clean its stage. Never adopt it, and never touch it while its
        // write is not known to be over (`ended`): then all of them stay, and on Windows nothing is prepared or written beside them.
        const copies = (await readdir(directory.path)).filter((name) => temporaryCredentialName(name, basename(path))).map((name) => join(directory.path, name));
        const over = copies.every((copy) => ended.has(endedKey(copy))) ? copies : [];
        if (process.platform === 'win32' && over.length !== copies.length) throw new Error(REFUSED);
        await assertPrivateDirectory(directory.path, path);
        const targets = existing ? [directory, target] : [directory];
        if (staged) {
            await restrictStagedWrite(targets, over, staged.temp, staged.write, staged.cleanup);
        } else if (process.platform === 'win32') {
            await startWindowsAcl(windowsPrepare(targets, over)).completed;
        } else {
            await restrict([directory]);
            await clearEnded(over);
            await restrict(targets);
        }
        for (const copy of over) ended.delete(endedKey(copy));
    } catch (error) {
        // Only our new empty leaf may be removed. Existing data and parent directories are never deleted.
        if (created) await rmdir(directory.path).catch(() => {});
        throw error instanceof SharedCredentialDirectoryError ? error : new Error(REFUSED);
    }
}

/**
 * A FILE THAT IS NOT A CREDENTIAL'S, BUT HOLDS A SECRET (services.json, host.token). On Windows a mode means nothing: such a file inherited SYSTEM and Administrators from the folder. It gets the same
 * owner-only ACL and the same read-back. A file that is not there is a refusal: the caller knows which files it means.
 */
export async function restrictPrivateFile(file: string): Promise<void> {
    if (process.platform !== 'win32') return;
    const target = { path: resolve(file), directory: false };
    if (!await inspect(target)) throw new Error(REFUSED);
    await withHelperOrALaunch(() => restrict([target]));
}

/** An empty new file that has the owner-only ACL from the moment it exists, and the same read-back, answered in words: a file that was not made fails the script. */
const WINDOWS_NEW_FILE = `
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $path=$given[0]
    $inheritance=[Security.AccessControl.InheritanceFlags]::None
    $acl=[Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.SetOwner($sid)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow))
    $stream=[IO.FileStream]::new($path,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Modify,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)
    $stream.Dispose()
    try {
    $actual=[IO.File]::GetAccessControl($path)
${OWNER_ONLY_READ_BACK}
    '${OWNER_ONLY}'
    } catch { '${NOT_OWNER_ONLY}' }
`;

/**
 * WHAT COMES OF MAKING ONE (Tynn #1397). A folder can give a new file other permissions than it was asked for (a network drive): only then the file, still empty, is restricted as one that is
 * there already, with the same read-back, and that is said. One that was not made, or that cannot be restricted, is a refusal.
 */
export async function newPrivateFile(ports: { readonly create: () => Promise<string>; readonly restrict: () => Promise<void>; readonly said: () => void }): Promise<void> {
    const made = (await ports.create()).trim();
    if (made === OWNER_ONLY) return;
    if (made !== NOT_OWNER_ONLY) throw new Error(REFUSED);
    await ports.restrict();
    ports.said();
}
let saidAfter = false;

/**
 * A NEW, EMPTY FILE THAT BELONGS TO THE PERSON WHO RUNS GENIE FROM ITS CREATION. The name must be the caller's alone (one with a random part): whatever is
 * there is never taken over.
 */
export async function createPrivateFile(file: string): Promise<void> {
    const path = resolve(file);
    if (process.platform !== 'win32') { await (await open(path, 'wx', 0o600)).close(); return; }
    let again = false;
    await newPrivateFile({
        create: () => withHelperOrALaunch(async () => {
            // The helper was lost on the way: it may have made the file before.
            if (again) await rm(path, { force: true });
            again = true;
            return (await startWindowsAcl(WINDOWS_NEW_FILE, [path]).completed).stdout.toString();
        }),
        restrict: () => withHelperOrALaunch(() => restrict([{ path, directory: false }])),
        // Once in a process: some of these files are written often.
        said: () => { if (!saidAfter) sayDiagnostic('PRIVATE_FILE_RESTRICTED_AFTER a folder gives new files other permissions than they are asked to have: each is made private while it is empty'); saidAfter = true; },
    });
}

/**
 * IS THIS FILE ITS OWNER'S ONLY? Read, never changed: on Windows the same read-back a restricted file must pass (a protected ACL, this user the owner and the
 * one rule), on POSIX no group or other bit. For a file Genie is handed and must not repair, such as a key an operator provides. A file it cannot read the
 * permissions of is not owner-only: the answer is never assumed.
 */
export async function isOwnerOnlyFile(file: string): Promise<boolean> {
    const path = resolve(file);
    if (process.platform !== 'win32') {
        try { const entry = await lstat(path); return entry.isFile() && (entry.mode & 0o077) === 0; } catch { return false; }
    }
    try {
        const { stdout } = await withHelperOrALaunch(() => startWindowsAcl(WINDOWS_OWNER_ONLY_CHECK, [path]).completed);
        return stdout.toString().replace(/\r/g, '').trim() === OWNER_ONLY;
    } catch { return false; }
}

/** Dedicated host-owned directories, using the same owner-only ACL and read-back as private files. */
export async function restrictPrivateDirectories(directories: readonly string[]): Promise<void> {
    const targets = directories.map(directory => ({ path: resolve(directory), directory: true }));
    for (const target of targets) if (!await inspect(target)) throw new Error(REFUSED);
    await withHelperOrALaunch(() => restrict(targets));
}

/** Staging's worker keeps this exact owner/DACL read-back, without the credential path's launch fallback. */
export async function restrictPrivateStagingTargets(targets: readonly Target[], through: WindowsHelper): Promise<void> {
    for (const target of targets) if (!await inspect(target)) throw new Error(REFUSED);
    if (process.platform !== 'win32') { await restrict(targets); return; }
    const began = performance.now();
    try { await through.run(windowsAcl(targets)).completed; }
    catch (error) { recordNativeFailure(error, began); throw new Error(REFUSED); }
}

/** Restrict existing storage before reading it or issuing a credential. Final links are refused. */
export async function preparePrivateCredential(file: string): Promise<void> {
    await withHelperOrALaunch(() => preparePrivateStorage(file));
}

/** Secure only the legacy FILE, never its shared parent, before moving into a private leaf. */
export async function migratePrivateCredential(legacyFile: string, file: string): Promise<void> {
    const legacy = { path: resolve(legacyFile), directory: false };
    const destination = { path: resolve(file), directory: false };
    try {
        if (legacy.path === destination.path) throw new Error(REFUSED);
        if (!await inspect(legacy)) return;
        await restrict([legacy]);
        await preparePrivateCredential(destination.path);
        // Two existing stores are ambiguous. Preserve both and require explicit recovery.
        if (await inspect(destination)) throw new Error(REFUSED);
        // Atomic rename removes the old name only on success. Failures retain the restricted old file.
        await rename(legacy.path, destination.path);
    } catch (error) { throw error instanceof SharedCredentialDirectoryError ? error : new Error(REFUSED); }
}

/** Where a private credential is kept: prepared before it is read, migrated from a legacy file, written in place. */
export interface PrivateCredentialStore {
    prepare(file: string): Promise<void>;
    migrate(legacyFile: string, file: string): Promise<void>;
    write(file: string, text: string): Promise<void>;
}

/** Genie's private store: an owner-only ACL on Windows (PowerShell), 0700/0600 elsewhere. */
export const PRIVATE_CREDENTIAL_STORE: PrivateCredentialStore = {
    prepare: (file) => preparePrivateCredential(file),
    migrate: (legacyFile, file) => migratePrivateCredential(legacyFile, file),
    write: (file, text) => writePrivateCredential(file, text),
};

/** Encrypted JSON is staged exclusively inside its private parent and restricted before replacement. */
export async function writePrivateCredential(file: string, text: string): Promise<void> {
    await withHelperOrALaunch(() => writePrivateCredentialOnce(file, text));
}

async function writePrivateCredentialOnce(file: string, text: string): Promise<void> {
    const temp = `${resolve(file)}.${randomUUID()}.tmp`;
    let created = false;
    const cleanup = async () => {
        // One that cannot be removed is known to be over all the same: this write has closed it. The next one clears it.
        if (created) await rm(temp, { force: true }).then(() => { created = false; }, () => { writesEnded([temp]); });
    };
    const stage = async () => {
        const handle = await open(temp, 'wx', 0o600);
        created = true;
        try { await handle.writeFile(text, 'utf8'); } finally { await handle.close(); }
    };
    try {
        if (process.platform === 'win32') {
            await preparePrivateStorage(file, { temp, write: stage, cleanup });
        } else {
            await preparePrivateCredential(file);
            await stage();
            await restrict([{ path: temp, directory: false }]);
        }
        await renameOver(temp, file);
    } finally { await cleanup(); }
}
