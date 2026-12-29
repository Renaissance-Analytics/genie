import type { SessionModelState } from '@particle-academy/prism-acp';
import { MOVE_BOUND_MS } from './account-move.js';

/**
 * CLAUDE ON SOMEBODY'S CLOUD (Tynn #752): agents whose models come from Amazon Bedrock, Google Vertex or Microsoft Foundry, paid per use to
 * that provider. The provider's own sign-in on this machine says who that is; Genie keeps the NAMES of the place (a profile, a region, a
 * project, a resource) and what its models are called there. Never a key, a token or the path of a key file.
 */
export type CloudKind = 'bedrock' | 'vertex' | 'foundry';
/** Claude Code's own variables for what a family of models is called at the provider. */
const FAMILY_VARIABLES = { opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL' } as const;
export type ModelFamily = keyof typeof FAMILY_VARIABLES;
export const MODEL_FAMILIES = Object.keys(FAMILY_VARIABLES) as readonly ModelFamily[];

export type CloudPlace = (
    | { readonly kind: 'bedrock'; readonly profile: string; readonly region: string }
    | { readonly kind: 'vertex'; readonly project: string; readonly region: string }
    | { readonly kind: 'foundry'; readonly resource: string }
) & { readonly models?: Readonly<Partial<Record<ModelFamily, string>>> };

/** What each place is made of, in the order a form asks for it. */
export const CLOUD_FIELDS = { bedrock: ['profile', 'region'], vertex: ['project', 'region'], foundry: ['resource'] } as const satisfies Record<CloudKind, readonly string[]>;
export const CLOUD_NAMES: Readonly<Record<CloudKind, string>> = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex', foundry: 'Microsoft Foundry' };

/** The provider's own program, which signs a person in there. */
export const CLOUD_PROGRAMS: Readonly<Record<CloudKind, { readonly binary: string; readonly name: string }>> = {
    bedrock: { binary: 'aws', name: 'The AWS CLI' }, vertex: { binary: 'gcloud', name: 'The Google Cloud CLI' }, foundry: { binary: 'az', name: 'The Azure CLI' },
};

/** Genie's own install of such a program, through the Toolchain, or its vendor's page where Genie has none. */
export type CloudTool = 'aws-cli' | 'gcloud' | 'azure-cli';
export type CloudInstall = { readonly name: string; /** Whose it is, and where it comes from. */ readonly by: string } & ({ readonly tool: CloudTool } | { readonly page: string; /** Why Genie does not install it here. */ readonly why?: string });
export const CLOUD_TOOLS: Readonly<Record<CloudTool, { readonly kind: CloudKind; readonly name: string; readonly by: string }>> = {
    'aws-cli': { kind: 'bedrock', name: 'AWS CLI', by: 'Amazon' }, gcloud: { kind: 'vertex', name: 'Google Cloud CLI', by: 'Google' },
    'azure-cli': { kind: 'foundry', name: 'Azure CLI', by: 'Microsoft' },
};
export const isCloudTool = (tool: string): tool is CloudTool => Object.hasOwn(CLOUD_TOOLS, tool);
const VENDOR_PAGES: Readonly<Record<CloudKind, string>> = {
    bedrock: 'https://aws.amazon.com/cli/', vertex: 'https://cloud.google.com/sdk/docs/install', foundry: 'https://learn.microsoft.com/cli/azure/install-azure-cli',
};
export const cloudToolOf = (kind: CloudKind): CloudTool => (Object.keys(CLOUD_TOOLS) as CloudTool[]).find((tool) => CLOUD_TOOLS[tool].kind === kind)!;
/** `why`: what keeps Genie from installing it on this machine (main/cloud-programs.ts `notHere`). */
export function cloudInstall(kind: CloudKind, platform: string, why: string | null = null): CloudInstall {
    const tool = cloudToolOf(kind), { name, by } = CLOUD_TOOLS[tool];
    return why === null && (platform === 'linux' || platform === 'win32') ? { name, by, tool } : { name, by, page: VENDOR_PAGES[kind], ...(why === null ? {} : { why }) };
}

export type BedrockPlace = Extract<CloudPlace, { readonly kind: 'bedrock' }>;
/** What an AWS profile is set up from (Tynn #1462): where a company signs in at Amazon and where that is, whose account, and as what. None is a secret. */
export interface AwsSetUp { readonly startUrl: string; readonly startRegion: string; readonly accountId: string; readonly role: string }
export const AWS_SET_UP_FIELDS = ['startUrl', 'startRegion', 'accountId', 'role'] as const satisfies readonly (keyof AwsSetUp)[];

/** Each becomes a variable and an argument of the provider's program: nothing that begins like an option, no line break. */
const SHAPES: Readonly<Record<string, RegExp>> = {
    profile: /^[A-Za-z0-9_][A-Za-z0-9_.@+= -]{0,127}$/,
    region: /^[a-z][a-z0-9-]{1,39}$/,
    project: /^[a-z][a-z0-9.:-]{3,99}$/,
    resource: /^[A-Za-z0-9][A-Za-z0-9-]{1,63}$/,
    startUrl: /^(?=.{9,512}$)https:[/][/][A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?:[/#][A-Za-z0-9._~/#-]*)?$/,
    startRegion: /^[a-z][a-z0-9-]{1,39}$/,
    accountId: /^[0-9]{12}$/,
    role: /^[A-Za-z0-9_+=,.@][A-Za-z0-9_+=,.@-]{0,63}$/,
};
const MODEL = /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,255}$/;

/** A field as a person typed it: what may stand there, or not. */
export const cloudFieldFits = (field: string, value: string): boolean => (MODEL_FAMILIES as readonly string[]).includes(field) ? MODEL.test(value) : SHAPES[field]?.test(value) === true;

/** A place as a window or the disk has it; `null` for anything else, a field nobody knows included: it could be a secret. */
export function cloudPlaceOf(value: unknown): CloudPlace | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { kind, models, ...rest } = value as Record<string, unknown>;
    if (kind !== 'bedrock' && kind !== 'vertex' && kind !== 'foundry') return null;
    const fields: readonly string[] = CLOUD_FIELDS[kind];
    if (Object.keys(rest).length !== fields.length || !fields.every((f) => typeof rest[f] === 'string' && cloudFieldFits(f, rest[f]))) return null;
    if (models === undefined) return { kind, ...rest } as CloudPlace;
    if (typeof models !== 'object' || models === null || Array.isArray(models)) return null;
    const named = Object.entries(models);
    if (!named.every(([family, name]) => (MODEL_FAMILIES as readonly string[]).includes(family) && typeof name === 'string' && MODEL.test(name))) return null;
    return { kind, ...rest, ...(named.length > 0 ? { models: Object.fromEntries(named) } : {}) } as CloudPlace;
}

/** The four names as a window sent them, or `null`: anything else beside them could be a secret. */
export function awsSetUpOf(value: unknown): AwsSetUp | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const names = value as Record<string, unknown>;
    return Object.keys(names).length === AWS_SET_UP_FIELDS.length && AWS_SET_UP_FIELDS.every((f) => typeof names[f] === 'string' && cloudFieldFits(f, names[f])) ? { ...names } as unknown as AwsSetUp : null;
}

/**
 * Why Genie sets up no profile of that name, or `null`. `default` is what every AWS program here goes by when it is told none. And the AWS CLI
 * asks whether a name is IN the word "plugins" (2.44.8, configure/__init__.py), so a piece of that word is written to a place of its own.
 */
export function profileSetUpRefusal(profile: string): string | null {
    if (profile === 'default') return 'Every AWS program on this machine uses the profile named default. Choose another profile name.';
    return 'plugins'.includes(profile) ? `The AWS CLI keeps the name ${profile} for itself. Choose another profile name.` : null;
}

/** What Claude Code is started with on it. The first makes it ignore any other choice of provider in a settings file. */
export function cloudEnv(place: CloudPlace): Record<string, string> {
    const models = Object.fromEntries(MODEL_FAMILIES.flatMap((f) => { const name = place.models?.[f]; return name === undefined ? [] : [[FAMILY_VARIABLES[f], name]]; }));
    return {
        CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1',
        // A model that is refused there is said to be: Claude Code would go on with another one by itself.
        CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1',
        ...(place.kind === 'bedrock' ? { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: place.profile, AWS_REGION: place.region }
            : place.kind === 'vertex' ? { CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: place.project, CLOUD_ML_REGION: place.region }
            : { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: place.resource }),
        ...models,
    };
}

/** A variable that says which provider, account or address Claude Code uses: the host's to set, on every account. */
export const choosesProvider = (name: string): boolean => /^(ANTHROPIC_|CLAUDE_|CODEX_HOME$)/i.test(name);
/** One a cloud's own programs and libraries read to know who is asking. On such an account none comes from a workspace. */
export const choosesCloud = (name: string): boolean => /^(AWS_|GOOGLE_|GCLOUD_|GCP_|CLOUDSDK_|CLOUD_ML_|VERTEX_|AZURE_|ARM_|MSI_|IDENTITY_)/i.test(name);

/** Settings of Claude Code's own that run a command which hands out credentials, or signs in: whose they are, nobody can say beforehand. */
const CREDENTIAL_COMMANDS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh'];
/** Names in a settings file that choose the provider, the account or the address, on every cloud. */
const PAYS_ANYWHERE = /^(ANTHROPIC_(API_KEY$|AUTH_TOKEN$|BASE_URL$|AWS_|BEDROCK_|FOUNDRY_|VERTEX_)|CLAUDE_CODE_(PROVIDER_MANAGED_BY_HOST$|OAUTH_TOKEN|USE_(ANTHROPIC_AWS|BEDROCK|FOUNDRY|MANTLE|VERTEX)$|SKIP_[A-Z_]*AUTH$))/;
/** The names the cloud of this account reads. Another cloud's are never asked for. */
const PAYS_THERE: Readonly<Record<CloudKind, RegExp>> = { bedrock: /^AWS_/, vertex: /^(GOOGLE_|GCLOUD_|GCP_|CLOUDSDK_|CLOUD_ML_|VERTEX_)/, foundry: /^(AZURE_|ARM_|MSI_|IDENTITY_)/ };
/** How a program prints and tries again. Any other name of that cloud counts as saying who pays, one nobody here knows included. */
const HARMLESS = /^AWS_(PAGER|MAX_ATTEMPTS|RETRY_MODE|DEFAULT_OUTPUT|CLI_AUTO_PROMPT|SDK_LOAD_CONFIG)$/;

/** What this account says itself, under every name the settings may say it. */
function saidByAccount(place: CloudPlace): Record<string, string> {
    const same: Record<string, string> = place.kind === 'bedrock' ? { AWS_DEFAULT_PROFILE: place.profile, AWS_DEFAULT_REGION: place.region }
        : place.kind === 'vertex' ? { GOOGLE_CLOUD_PROJECT: place.project, GCLOUD_PROJECT: place.project, CLOUDSDK_CORE_PROJECT: place.project }
        : {};
    return { ...cloudEnv(place), ...same };
}

/** Whether a variable of that name sends Claude Code to another provider, account or address, whichever account it runs on. */
export const paysElsewhere = (name: string): boolean => PAYS_ANYWHERE.test(name.toUpperCase());

/**
 * What in a settings file says something else than this account about who pays, by name and never by value; none = nothing. `console`: an
 * account with an API key (Tynn #1452), where any such name is something else: it is not compared, for it would be the key.
 */
export function payingSettings(settings: unknown, place: CloudPlace | 'console'): string[] {
    if (typeof settings !== 'object' || settings === null) return [];
    const { env } = settings as Record<string, unknown>;
    const ours = place === 'console' ? {} : saidByAccount(place);
    const others = Object.entries(typeof env === 'object' && env !== null ? env : {}).filter(([written, value]) => {
        const name = written.toUpperCase();
        if (!PAYS_ANYWHERE.test(name) && (place === 'console' || !PAYS_THERE[place.kind].test(name) || HARMLESS.test(name))) return false;
        return !Object.hasOwn(ours, name) || String(value) !== ours[name];
    });
    return [...CREDENTIAL_COMMANDS.filter((name) => Object.hasOwn(settings, name)), ...others.map(([written]) => written)];
}

const familyOf = (model: string): ModelFamily | undefined => MODEL_FAMILIES.find((f) => new RegExp(`(^|[^a-z])${f}([^a-z]|$)`, 'i').test(model));
/** Claude Code's own short names, which mean something on every account. */
const SHORT = /^(opus|sonnet|haiku|best|default|opusplan)(\[1m\])?$/i;

/**
 * THE MODEL AN AGENT HAD CHOSEN, ON THE ACCOUNT IT RUNS ON NOW. A cloud has its own names for the models: a family is asked for there, and a
 * full name of Anthropic's becomes its family. The agent's choice itself stays as it is, for the next account.
 */
export function modelOn(model: string | undefined, place: CloudPlace | undefined): { readonly model?: string; readonly changed: boolean } {
    if (model === undefined) return { changed: false };
    if (place === undefined || SHORT.test(model)) return { model, changed: false };
    const family = familyOf(model);
    return family === undefined ? { changed: true } : { model: family, changed: true };
}

/**
 * WHICH MODEL IT REALLY IS. At a start Claude Code looks whether the account may use its default model, and takes another by itself when not;
 * that cannot be switched off, only avoided by naming the models. So what it then says it uses is compared with what was asked for.
 */
export function modelUsedWords(chosen: string | undefined, used: string, place: CloudPlace, label: string): { readonly level: 'info' | 'warning'; readonly message: string } | null {
    const plain = (name: string) => name.replace(/\[1m\]$/i, '').toLowerCase();
    const family = familyOf(modelOn(chosen, place).model ?? '');
    const named = family === undefined ? undefined : place.models?.[family];
    if (named !== undefined && plain(named) === plain(used)) return null;
    if (named !== undefined || (family !== undefined && familyOf(used) !== family)) return { level: 'warning', message: `This agent asked for ${named ?? family} on ${label}, and Claude Code uses ${used} instead.` };
    const why = family === undefined ? 'No model was chosen for it' : `The account names no model for ${family}`;
    return { level: 'info', message: `On ${label} this agent uses ${used}. ${why}, so Claude Code chose it.` };
}

/** What to choose from there: Claude Code's own short names, with what the account calls them, if it does. Nobody is asked: a list costs a start. */
export function cloudModels(place?: CloudPlace): SessionModelState {
    const named = MODEL_FAMILIES.map((family) => { const there = place?.models?.[family]; return { modelId: family, name: `${family[0]!.toUpperCase()}${family.slice(1)}`, ...(there === undefined ? {} : { resolvedModel: there }) }; });
    return { availableModels: [{ modelId: 'default', name: 'Default', isDefault: true }, ...named], currentModelId: null };
}

/** Where such an account is, by the names the person gave. */
export const cloudWhere = (place: CloudPlace): string => [CLOUD_NAMES[place.kind], ...(place.kind === 'bedrock' ? [place.profile, place.region] : place.kind === 'vertex' ? [place.project, place.region] : [place.resource])].join(' \u00b7 ');

/** What the test turn of an account said. */
export type CloudTestState = { readonly state: 'running' } | { readonly state: 'works'; /** What Claude Code said it started on. */ readonly model: string | null; readonly at: number } | { readonly state: 'failed'; readonly reason: string; readonly at: number };

/** Said before a switch to it (core/account-move.ts): the models, then what becomes of the agents' work. Nothing when none runs. */
export function switchNotes(chosen: ReadonlyArray<string | undefined>, place: CloudPlace, label: string): string[] {
    return chosen.length === 0 ? [] : [...modelChangeWords(chosen, place, label), `Each agent keeps its chat. One that is working moves after its current step, or after ${MOVE_BOUND_MS / 1000} seconds.`];
}

/** Said before a switch to it, one line for each model the provider's agents had chosen. */
export function modelChangeWords(chosen: ReadonlyArray<string | undefined>, place: CloudPlace, label: string): string[] {
    const counts = new Map<string, number>();
    for (const model of chosen) if (model !== undefined) counts.set(model, (counts.get(model) ?? 0) + 1);
    return [...counts].map(([model, count]) => {
        const family = familyOf(modelOn(model, place).model ?? '');
        const there = family === undefined ? 'the model Claude Code starts with' : place.models?.[family] ?? `the ${family} Claude Code picks`;
        return `${count} ${count === 1 ? 'agent' : 'agents'} on ${model} ${count === 1 ? 'uses' : 'use'} ${there} on ${label}.`;
    });
}
