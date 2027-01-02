/**
 * THE NOTES THIS WINDOW CARRIES (Tynn #1075): the parts' release documents as they were when this client was built. A client is often
 * newer than its host, whose book then has no notes for it. Loaded only when What's New needs them (WhatsNewWindow.tsx).
 */
const files = import.meta.glob(['../../docs/releases/host-v*.md', '../../docs/releases/client-v*.md', '../../docs/releases/browser-v*.md'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const PART_NOTES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(files).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1, -'.md'.length), text]));
