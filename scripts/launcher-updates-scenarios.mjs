// WHAT EACH ROW OF launcher-updates-row.mjs HAS TO HAVE DONE (Tynn #1146). A part of a scenario leaves its mark as it ends; the
// row's last line says the sentences of the marks that were left and no other, and a mark that is missing makes the row red: a
// row that runs another one's scenario cannot be green, nor say what it did not see.
//
// {old}, {next} and {agents} are the two builds and how many agents run.

export const SCENARIOS = {
    'client-only-update': {
        'client-updated': "the client and the browser went to {next} from the launcher's feed while the host and every provider kept their pids and every tick streamed, and the next window ran {next}",
        'client-taken-back': 'a client that closed as it started, three times, was taken back, and Genie said so; a good one stayed',
    },
    'host-update': {
        'host-updated': "the host went {old} -> {next} through its own drain and the launcher's swap",
        'agents-back': 'every agent came back once',
    },
    'host-update-rollback': {
        'went-back': 'a host {next} that did not come up was ended and Genie went back to {old}, not in safe mode, and said so',
        'agents-back': 'every agent came back once',
    },
    'host-update-slow-tools': {
        'host-updated': 'a launcher that waits a minute in all took the host {old} -> {next}',
        'slow-tools': 'with a 90 s tool update due, the agents started only once it had ended',
        'agents-back': 'every agent came back once',
    },
    'host-update-rollback-hung': {
        'never-served': 'the host {next} booted and never served',
        'went-back': 'it was ended and Genie went back to {old}, not in safe mode, and said so',
        'agents-back': 'every agent came back once',
        'things-back': 'the kept process and the site run again',
    },
    'host-update-launcher-ends': {
        'launcher-ended': 'the launcher was ended as the host {old} stopped its agents for {next}, and one host {next} runs, with Genie open',
        'agents-back': 'every agent came back once',
        'things-back': 'the kept process and the site run again',
    },
    'host-update-fails': {
        'launcher-refused': 'a launcher that could not write down what it does refused, and everything went on, nothing stopped',
        'went-back-between': 'a host that stood still was ended by a launcher started in between, the host {next} did not come up, and Genie went back to {old}, not in safe mode, and said so',
        'stopped-stays': 'what ran came back once, and the agent the person had stopped did not',
    },
    'launcher-self-update': {
        'launcher-updated': 'the launcher {old} handed its endpoint to {next}; the host and every provider kept their pids',
    },
    'launcher-first': {
        'all-updated': 'one click on Update all took the launcher {old} -> {next} first, and the new one took the client, the browser and the host there; {agents} agents came back once',
    },
    'version-skew': {
        'new-client-old-host': 'the installed client {next} ran against the installed host {old}, a turn streamed both ways',
        'old-client-new-host': 'the client {old} ran against the host {next}, a turn streamed both ways',
    },
    links: {
        'links-opened': "a sign-in, another computer's window and an unknown address reached the installed client {old} through the system's handler, with no failed start counted, the host and every provider untouched",
    },
};

/** What `row` may say it has done, and which of its parts did not run. */
export function whatRan(row, marks, names) {
    const parts = Object.entries(SCENARIOS[row] ?? {});
    const words = (text) => text.replace(/[{](old|next|agents)[}]/g, (_, name) => String(names[name]));
    return {
        said: parts.filter(([mark]) => marks.has(mark)).map(([, text]) => words(text)).join('; '),
        missing: parts.filter(([mark]) => !marks.has(mark)).map(([mark]) => mark),
    };
}
