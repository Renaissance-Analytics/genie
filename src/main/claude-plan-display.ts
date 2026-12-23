import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { claudePlanName, MAX_UNSURE, type ClaudePlanFacts } from '../core/plan-name.js';

/**
 * THE PLAN'S DISPLAY NAME, WHEN THE CLI'S ANSWER CANNOT TELL MAX FROM ULTRA (Tynn #1236). prism-acp's account status leaves out the
 * tier `claude auth status` prints, so an added account only said "max". Claude Code keeps the name beside the sign-in's email in its
 * own `.claude.json` (`oauthAccount`): in the account's folder, or in the home for the default one. That file is READ, never written,
 * and only those two fields of it are taken; it holds no sign-in, and the file that does is never opened.
 */
export interface PlanDisplayPorts {
    readonly home: string;
    readonly read?: (file: string) => Promise<string>;
}

/** The name kept for THAT email, or `null`: no file, one that does not read, or somebody else's. */
export async function claudePlanDisplay(configDir: string | null, email: string | null | undefined, ports: PlanDisplayPorts): Promise<string | null> {
    if (!email) return null;
    try {
        const kept: unknown = JSON.parse(await (ports.read ?? ((file: string) => readFile(file, 'utf8')))(join(configDir ?? ports.home, '.claude.json')));
        const account = (kept as { oauthAccount?: { emailAddress?: unknown; planDisplayName?: unknown } | null } | null)?.oauthAccount;
        if (typeof account?.emailAddress !== 'string' || typeof account.planDisplayName !== 'string') return null;
        return account.emailAddress.toLowerCase() === email.toLowerCase() ? account.planDisplayName : null;
    } catch {
        return null;
    }
}

/** What the CLI said of an account in that folder, with the display name when its plan cannot be named without it. */
export async function withPlanDisplay<T extends { readonly email?: string | null | undefined } & ClaudePlanFacts>(status: T, configDir: string | null, ports: PlanDisplayPorts): Promise<T & { readonly planDisplayName?: string }> {
    if (claudePlanName(status) !== MAX_UNSURE) return status;
    const planDisplayName = await claudePlanDisplay(configDir, status.email, ports);
    return planDisplayName === null ? status : { ...status, planDisplayName };
}
