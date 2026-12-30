/**
 * FILES THAT HOLD SECRETS, BY THEIR NAME (Tynn #1360). What is typed in one and not saved is never written to a second place on
 * disk: the file itself stays the only one. By name alone, so it is known before anything is typed; what an ordinary file
 * holds is not looked at.
 */
const NAMES = new Set([
    '.envrc', '.npmrc', '.pypirc', '.netrc', '_netrc', '.pgpass', '.my.cnf', '.htpasswd', '.git-credentials', '.dockercfg', '.vault-token', '.vault_pass', '.s3cfg', '.boto', '.dev.vars',
    'credentials', 'application_default_credentials.json', 'kubeconfig',
    'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'id_ed25519_sk',
]);
const ENDINGS = ['.env', '.pem', '.key', '.p8', '.p12', '.pfx', '.ppk', '.jks', '.keystore', '.kdbx', '.tfvars', '.tfstate'];
/** The same file for another place: `.env.production`, `.env-local`, `.dev.vars.staging`. */
const BEGINNINGS = ['.env.', '.env-', '.env_', '.dev.vars.'];
/** Two of them have an ordinary name in a folder of their own. */
const IN_FOLDER = ['.docker/config.json', '.kube/config'];
/** `.env.example` and its like are shared on purpose. */
const TEMPLATE = /[._-](?:example|sample|template|dist)$/;
/** A sign-in that a program keeps is one too, with a dot before its name or without. */
const SECRETS = /^[.]?(?:auth|secrets?|credentials|service-account.*)[.](?:json|ya?ml|toml|ini|txt)$/;

/** `path`: in its workspace, with `/`. */
export function secretFile(path: string): boolean {
    const whole = path.toLowerCase(), name = whole.split('/').pop() ?? '';
    if (TEMPLATE.test(name)) return false;
    return NAMES.has(name) || BEGINNINGS.some((start) => name.startsWith(start)) || ENDINGS.some((end) => name.endsWith(end)) || SECRETS.test(name)
        || IN_FOLDER.some((at) => whole === at || whole.endsWith(`/${at}`));
}
