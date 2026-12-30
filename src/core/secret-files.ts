/**
 * FILES THAT HOLD SECRETS, BY THEIR NAME (Tynn #1360). What is typed in one and not saved is never written to a second place on
 * disk: the file itself stays the only one. By name alone, so it is known before anything is typed; what an ordinary file
 * holds is not looked at.
 */
const NAMES = new Set([
    '.envrc', '.npmrc', '.yarnrc.yml', '.terraformrc', 'terraform.rc', '.mcp.json', '.pypirc', '.netrc', '_netrc', '.pgpass', '.my.cnf', '.htpasswd', '.git-credentials', '.dockercfg', '.vault-token', '.vault_pass', '.s3cfg', '.boto', '.dev.vars',
    'credentials', 'application_default_credentials.json', 'kubeconfig',
    'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'id_ed25519_sk',
]);
const ENDINGS = ['.env', '.pem', '.key', '.p8', '.p12', '.pfx', '.ppk', '.jks', '.keystore', '.kdbx', '.tfvars', '.tfvars.json', '.tfstate'];
/** The same file for another place: `.env.production`, `.env-local`, `.dev.vars.staging`. */
const BEGINNINGS = ['.env.', '.env-', '.env_', '.dev.vars.'];
/** Some have an ordinary name in a folder of their own. */
const IN_FOLDER = ['.docker/config.json', '.kube/config', '.cursor/mcp.json', '.vscode/mcp.json'];
/** A key in `.ssh` may have any name; these are what else is there. */
const SSH = /(?:^|[/])[.]ssh[/](.+)$/;
const SSH_ORDINARY = /^(?:config|known_hosts|authorized_keys|config[.]d[/].*|.*[.]pub)$/;
/** `.env.example` and its like are shared on purpose. */
const TEMPLATE = /[._-](?:example|sample|template|dist)$/;
/** A sign-in that a program keeps is one too, with a dot before its name or without. */
const SECRETS = /^[.]?(?:auth|secrets?|credentials|service[-_]?account.*|client[-_]?secrets?(?:[-_.].*)?)[.](?:json|ya?ml|toml|ini|txt)$/;
/** The same for one place: `secrets.production.json`. Not when that says it is a template. */
const SECRETS_FOR = /^[.]?(?:secrets?|credentials)[-_.](?!(?:.*[-_.])?(?:example|sample|template|dist)[.])[^/]+[.](?:json|ya?ml|toml|ini)$/;
/** A copy holds what its original holds: `server.key.bak`, `id_rsa.old`, `server (1).pem`. */
const COPY_ENDING = /(?:[._-](?:bak|backup|old|orig|save|copy)|~|[.][0-9]+)$/;
const COPY_MARK = / (?:(?:- )?copy(?: ?[(]?[0-9]+[)]?)?|[(][0-9]+[)])(?=[.][^./]*$|$)/;
function original(path: string): string {
    let now = path.replace(COPY_MARK, '');
    for (let next = now.replace(COPY_ENDING, ''); next !== now && !/(?:^|[/])$/.test(next); next = now.replace(COPY_ENDING, '')) now = next;
    return now;
}

/** `path`: in its workspace, with `/`. */
export function secretFile(path: string): boolean {
    const whole = original(path.toLowerCase()), name = whole.split('/').pop() ?? '';
    if (TEMPLATE.test(name)) return false;
    const inSsh = SSH.exec(whole)?.[1];
    if (inSsh !== undefined) return !SSH_ORDINARY.test(inSsh);
    return NAMES.has(name) || BEGINNINGS.some((start) => name.startsWith(start)) || ENDINGS.some((end) => name.endsWith(end)) || SECRETS.test(name) || SECRETS_FOR.test(name)
        || IN_FOLDER.some((at) => whole === at || whole.endsWith(`/${at}`));
}
