/** WHAT IS PINNED WHEN THE PHONE COMES (Tynn #1611), in the host's own file, as it stood before this start. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const agentId = `agent_${'a1b2c3d4'.repeat(4)}`, now = Date.now(), MIN = 60_000;
const pin = (id, ago, over) => ({ id: `pin_${id}`, agentId, agentName: 'atlas', workspaceId: 'tynn', workspaceName: 'proof', text: '', at: now - ago * MIN, pinnedAt: now - ago * MIN, rev: 1, seen: 0, ...over });
const ANSWERS = [
    '**1. Can the shop open on Friday?**\nYes. The last check ended without a fault.',
    '**2. What does the new hosting cost?**\n\n| | Now | After |\n|---|---|---|\n| Hosting | $40 | $46 |\n| Backups | $0 | $5 |',
    '**3. Which orders were lost?**\nNone. Three came in late, and each has its receipt:\n\n- 1041, in at 09:12\n- 1042, in at 09:15\n- 1047, in at 09:31',
    ...Array.from({ length: 12 }, (_, i) => `Order ${1050 + i} was compared with its payment line by line, and both say the same.`),
    'The end of the answers.',
];
const pins = [
    pin('answers', 5, { kind: 'info', title: 'Answers to your three questions', text: ANSWERS.join('\n\n') }),
    pin('payments', 20, { kind: 'todo', title: 'Switch on the live payments', steps: ['Open the [dashboard](https://pay.example.com).', 'Press **Activate**.', 'Send one order of $1.'] }),
    pin('plan', 45, { kind: 'info', title: 'The plan for the move', text: 'The move is on Sunday now, from 06:00.', rev: 2, seen: 1 }),
    pin('said', 90, { kind: 'message', who: 'agent', from: 'atlas', title: 'The staging copy runs', text: 'The staging copy runs at `https://store.gen`.', seen: 1 }),
];
const dir = join(homedir(), '.genie', 'runtime');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'pins.json'), JSON.stringify({ pins }, null, 2));
console.log(`${pins.length} pins seeded`);
