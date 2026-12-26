/**
 * WHY AN AGENT HAS NO TYNN IN A TAKE OVER (Tynn #1230). Its workspace is linked to Tynn and Genie could not give the terminal the
 * agent's own key, so the name is denied there and the window says so in one line. A workspace with no link has nothing to say.
 */
const WHY = {
    refused: 'Genie is not signed in to Tynn. Sign in (Settings → Accounts), then open it again.',
    offline: 'Tynn did not answer. Close this window and open it again once it does.',
    'update-genie': 'this Genie is too old for Tynn. Update Genie, then open it again.',
    'update-tynn': 'Tynn is too old for this Genie. Open it again once Tynn is updated.',
    inactive: 'its Tynn key does not work. The agent’s page says why and what to do. Then open it again.',
    conflict: 'it has no place of its own in Tynn from this computer. The agent’s page says why and what to do once it has started here. Then open it again.',
    pending: 'a request for its key got no answer. The agent’s page says what to do. Then open it again.',
    storage: 'its key could not be read from the keychain. Unlock the keychain, then open it again.',
    'not-kept': 'Genie could not read or save its record of the agent’s Tynn key. Restart Genie, then open it again.',
    workspace: 'the workspace’s link to Tynn could not be read. Check the workspace, then open it again.',
    failed: 'Genie could not get its key. Close this window and open it again.',
} as const;
export type NoTynn = keyof typeof WHY;
export const NO_TYNN_REASONS = Object.keys(WHY) as readonly NoTynn[];

export const isNoTynn = (value: unknown): value is NoTynn => typeof value === 'string' && Object.hasOwn(WHY, value);
export const noTynnWords = (why: NoTynn): string => `This agent has no Tynn in this window: ${WHY[why]}`;
