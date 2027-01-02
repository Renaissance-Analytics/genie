/**
 * A SLICE OF THE LIVED-IN WORKSPACE WITH ALL IT CAN HAVE (Tynn #1828), as GET /slices/{id} answers it: a long description, criteria,
 * fourteen tasks, four run attempts, a history of eleven moves, evidence, handoffs and corrections, the issue it came from and its
 * Spike group. Every name is made up.
 */
const at = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const agent = (name) => ({ type: 'agent', id: `g-${name}`, name }), person = (name) => ({ type: 'user', id: `u-${name.toLowerCase().replace(/ /g, '-')}`, name });
const BUILDER = agent('docs-writer'), REVIEWER = agent('api-reviewer'), LEAD = person('Workshop Lead');
const WEB = 'https://tynn.ai', PULL = 'https://github.com/riverside-print-works/storefront/pull';
const DESCRIPTION = `A returning customer sees **what changes for them** before they order, on a page of its own. Until now it stood in the mail alone, and nobody found it again.

## What the person sees

1. The basket says from which order on the discount begins, with the amount.
2. A press on it opens the page, in the language of the shop.
3. Back leads to the basket, with everything in it as it was.

> The workshop asked for one page that can be printed and laid beside the till.

- Prices are read in one place only: \`prices/total.ts\`.
- The page is there without signing in, and says so.
- An address this long stays on the page too: https://storefront.example.invalid/returning-customers/what-changes-for-you?from=basket&season=spring-and-summer-catalogue

| Orders in a year | Discount |
| --- | --- |
| 3 to 5 | 5 % |
| 6 and more | 8 % |
`;
const TASKS = [
    ['Write down when the discount begins', 'done'], ['The basket says it, with the amount', 'done'], ['The page, from the basket and from the mail', 'done'], ['The table of discounts is read from the same place as the total', 'done'],
    ['The page in the three languages of the shop', 'done'], ['A customer with no order yet is told how it begins', 'done'], ['Printed, it fits one sheet', 'qa'], ['The page says who to ask, with the hours of the workshop', 'qa'],
    ['The mail of an order links to it and no longer explains it a second time, in any of the eleven mails the shop sends', 'doing'], ['An order that was written off does not count', 'doing'], ['The old link of last season leads here', 'backlog'],
    ['A note for the people at the till', 'backlog'], ['Waits for the words of the accountant about gift vouchers', 'blocked'], ['A picture of the old page', 'archived'],
].map(([title, status], i) => ({ id: `t-${i + 1}`, task_number: 640 + i, title, status, order: i + 1 }));
const MOVES = [
    [null, 'proposed', 'propose', LEAD, null], ['proposed', 'ready', 'ready', LEAD, null], ['ready', 'running', 'run', BUILDER, null], ['running', 'blocked', 'block', BUILDER, 'The discount of a shared address is not decided'],
    ['blocked', 'running', 'unblock', LEAD, 'Each person has their own count, also at one address'], ['running', 'awaiting_review', 'submit', BUILDER, null], ['awaiting_review', 'running', 'reject', REVIEWER, 'The table on the page and the total of the basket do not agree for six orders: 8 % on the page, 5 % in the basket'],
    ['running', 'ready', 'abandon', BUILDER, null], ['ready', 'running', 'run', BUILDER, null], ['running', 'awaiting_review', 'submit', BUILDER, null],
].map(([from, to, verb, actor, reason], i) => ({ id: `tr-${i + 1}`, from, to, verb, actor, via: 'mcp', reason, at: at(-12 + i) }));
const run = (n, actor, outcome, pull, cost) => ({ id: `run-${n}`, attempt_no: n, actor, outcome, started_at: at(-11 + n * 2), ended_at: outcome === null ? null : at(-10.6 + n * 2), pr_url: pull ? `${PULL}/${pull}` : null, head_commit: pull ? `${n}f0c9a7be21d4488` : null, cost_known: cost !== null, cost_usd: cost?.[0] ?? null, cost_source: cost?.[1] ?? null });
const proof = (n, kind, outcome, actor, over = {}) => ({ id: `ev-${n}`, kind, outcome, gate_name: null, commit: '9f0c9a7be21d4488', url: null, note: null, source: 'asserted', actor, at: at(-3 + n / 4), ...over });

/** `over`: what is different this time (who may change it, where it stands). `id` and `number` are the card's. */
export function fullSlice(id, number, over = {}) {
    return { schema: 'slice.v1', slice: {
        id, number, slug: 'what-changes-for-returning-customers', title: 'What changes for returning customers, as a page of its own that is found again from the basket, the mail and the order history', kind: 'slice', revision: 9,
        state: 'awaiting_review', state_label: 'Awaiting review', merged_commit: '9f0c9a7be21d4488aa10', merged_at: at(-1), accepted_at: null, release_id: 'rel-24', order: 1, negative_case: null, refusal: null, updated_at: at(-0.1),
        description: DESCRIPTION, acceptance_criteria: ['From the basket to the page and back, nothing in the basket is lost', 'The page and the basket name the same discount, for every number of orders', 'Without an order yet, the page says how it begins', 'Printed, it is one sheet'],
        source_issue: { number: 88, title: 'The total in the mail is not the one on the checkout page when a discount applies', url: `${WEB}/p/riverside-print-works-storefront/issues?issue=i-88` },
        spike_group: { number: 4, question: 'Where do returning customers look for what changes for them: the basket, the mail or a page?', overdue: false, url: `${WEB}/p/riverside-print-works-storefront/spikes?group=4` },
        claimed_by: BUILDER, tasks: TASKS, transitions: MOVES,
        runs: [run(4, BUILDER, 'submitted', 231, [2.41, 'attested']), run(3, BUILDER, 'abandoned', null, [0.36, 'reported']), run(2, BUILDER, 'changes_requested', 226, null), run(1, agent('storefront-checkout'), 'failed', null, null)],
        evidence: [
            proof(1, 'gate_run', 'fail', BUILDER, { gate_name: 'scripts/gate.sh', url: 'https://ci.example.invalid/runs/2310', note: 'Two tests of the basket were red' }), proof(2, 'gate_run', 'pass', BUILDER, { gate_name: 'scripts/gate.sh', url: 'https://ci.example.invalid/runs/2318', source: 'attested' }),
            proof(3, 'review', 'changes_requested', REVIEWER, { note: 'The table on the page says 8 %, the basket 5 %. Read both from the same place.' }), proof(4, 'screenshot', null, BUILDER, { url: 'https://ci.example.invalid/pictures/2318', note: 'The page at 1440 and 480' }),
        ],
        acceptance: { open: true, can_review: true, review_problem: null, urls: { accept: `${WEB}/slices/${id}/accept`, reject: `${WEB}/slices/${id}/reject` }, checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: false }, { key: 'merged', label: 'The merged commit is recorded', met: true }, { key: 'gate', label: 'A gate pass at the merged commit', met: true }, { key: 'review', label: 'An independent review', met: false }] },
        receipts: {
            urls: { correction: `${WEB}/slices/${id}/corrections` },
            handoffs: [
                { id: 'h-1', status: 'pending', from: BUILDER, to: LEAD, at: at(-0.4), authorized_next_action: 'Look at the page at the till and say whether it can be printed there', verified_facts: ['The gate passed at the merged commit', 'The page opens from the basket, the mail and the order history'], open_questions: ['Do gift vouchers count as an order?'], deadline: at(2), remaining_budget: null, acknowledgement: null, can_acknowledge: true },
                { id: 'h-2', status: 'acknowledged', from: agent('storefront-checkout'), to: BUILDER, at: at(-8), authorized_next_action: 'Go on with the page; the basket is done', verified_facts: ['The basket says when the discount begins'], open_questions: [], deadline: null, remaining_budget: null, acknowledgement: { by: BUILDER, at: at(-7.9) }, can_acknowledge: false },
            ],
            corrections: [
                { id: 'c-1', status: 'candidate', claim: 'The page says "from the third order on"; the basket begins with the fourth', reporter: LEAD, at: at(-0.3), adjudicator: null, adjudicated_at: null, note: null, can_adjudicate: true },
                { id: 'c-2', status: 'adjudicated_preference', claim: 'The table would read better with the highest discount first', reporter: REVIEWER, at: at(-2), adjudicator: LEAD, adjudicated_at: at(-1.5), note: 'Kept as it is: the shop lists them upwards everywhere', can_adjudicate: false },
            ],
        },
        ...over,
    } };
}
