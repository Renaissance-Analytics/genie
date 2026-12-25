/**
 * THE CLAUDE CODE AN AGENT NEEDS (Tynn #1192). An agent whose tool setting asks about calls runs with prism-acp's `permissionPrompts`,
 * which needs this version; the driver ends a session on an older one, and says which it needs and which it found
 * (core/plugin-guard.ts `startFailureWords`). The card has the button that updates it (core/claude-start-failure.ts).
 */
export const CLAUDE_CLI_MINIMUM = '2.1.310';
