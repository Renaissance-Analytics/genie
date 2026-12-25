import { permissionDecisionFor } from './agent-ops.js';
import type { AgentPermissions } from './identity.js';
import type { PluginOptions } from './plugin-guard.js';

/**
 * THE TOOL SETTING AND A FILE'S OWN SHELL LINES (Tynn #1192). A skill or command file can hold shell lines.
 * The driver takes `shellLines` at launch and changes it on a running session: `run` for "all tools", `block` for "ask before
 * shell commands" and "edits only", and in a workspace that is not trusted.
 *
 * Under `block` the skill is used all the same: in place of what a line prints, the model reads that it did not run, and it can
 * ask for the command as a call like any other. A change holds from the next prompt or call on, not for one already made.
 *
 * `block` is Claude Code's own `disableSkillShellExecution`. main/skill-steps.ts says when the use of a skill is asked about.
 *
 * THE SEAM TO PRISM-ACP is here: the option (`permissionPromptsWith`), the driver's method (`SessionDriver.setShellLines`),
 * the codes it fails with (`refusalOf`), and the mark of a call it refused as too long (`tooLongOf`).
 */
export type ShellLines = 'run' | 'block';

/** A Claude agent's tool setting now, for calls and for shell lines alike. */
export interface ToolSetting {
    readonly answer: 'allow' | 'ask' | 'deny';
}

/** Autonomous changes who answers a question, not this: a file's shell lines run for "all tools" only. */
export const toolSettingOf = (permissions: AgentPermissions | undefined, untrusted: boolean): ToolSetting => ({ answer: permissionDecisionFor(permissions, { untrusted }) });

/** The driver's `permissionPrompts`: the tools it asks about, the mode it starts with, and its guard against plugins (plugin-guard.ts). */
export const permissionPromptsWith = (tools: readonly string[], shellLines: ShellLines, plugins?: PluginOptions): { permissionPrompts: { tools: readonly string[]; shellLines: ShellLines; plugins?: PluginOptions } } => ({ permissionPrompts: { tools, shellLines, ...(plugins ? { plugins } : {}) } });

/** Genie's own limit for a change; the driver answers in 30 s at most. */
export const SHELL_LINES_CHANGE_MS = 35_000;
/** How soon a change the driver could not start yet is tried again, when no question of Genie's own is open. */
const AGAIN_MS = 500;

/** Why the driver did not change the mode (`code` of its error); `null` when it gave none, or never answered. */
type ChangeRefusal = 'refused' | 'no-answer' | 'question-open' | 'unavailable' | null;
const REFUSALS: Readonly<Record<string, ChangeRefusal>> = {
    shell_lines_refused: 'refused', shell_lines_no_answer: 'no-answer', shell_lines_question_open: 'question-open', shell_lines_unavailable: 'unavailable',
};
const refusalOf = (error: unknown): ChangeRefusal => REFUSALS[String(typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : '')] ?? null;

/** What a call is judged by. */
export interface ShellLinesNow extends ToolSetting {
    /** The mode the setting asks for. */
    readonly mode: ShellLines;
    /** Nothing has to be blocked, or it is known that it is. Without it no call gets a yes by itself. */
    readonly sure: boolean;
}

export interface ShellLinesOptions {
    /** Read at each use. */
    readonly setting: () => ToolSetting;
    /** The session has the mode the setting asks for again: work that waited can go. */
    readonly onChanged?: () => void;
    /** A change to that mode failed. `ended`: the driver ends, or has ended, the session itself when it could not make sure of `block`. */
    readonly onFailed?: (mode: ShellLines, ended: boolean) => void;
    readonly limitMs?: number;
}

/**
 * One run's shell-lines mode: what the process has, and the one place that changes it.
 *
 * To `block`: at once, also while a question is open, and each call waits for it. If it fails, the driver ends the session;
 * until then, and if it did not, no call gets a yes by itself and no work goes in.
 *
 * To `run`: once no question of the session is open. A call is such a question, so it does not wait: it is judged with the
 * session as it is, which is the stricter mode. If it fails, the session goes on in `block`, which is safe.
 */
export class ShellLinesGate {
    readonly #options: ShellLinesOptions;
    #launched = false;
    /** What the process is known to have; `null` while a change is under way, and after one that failed without an answer. */
    #has: ShellLines | null = null;
    #capped = false;
    #bare = false;
    #up = false;
    #failed: { readonly mode: ShellLines; readonly ended: boolean } | null = null;
    /** The change under way; a `block` replaces a `run`. */
    #flight: { readonly mode: ShellLines; readonly over: Promise<void> } | null = null;
    #again: ReturnType<typeof setTimeout> | undefined;
    /** The session's questions that are not answered yet. */
    #open = 0;
    /** Work was turned away until the change is over. */
    #waited = false;
    #change: (mode: ShellLines) => Promise<void> = () => Promise.reject(new Error('no session'));

    constructor(options: ShellLinesOptions) { this.#options = options; }

    /** How the running session is changed. */
    attach(change: (mode: ShellLines) => Promise<void>): void { this.#change = change; }

    /** The mode to launch with. `block`: this run never gets another (its workspace was not trusted at launch).
     * `bare`: it asks nothing and cannot be changed, so it stays in `run`; under a stricter setting it gets no work and is ended. */
    launch(atMost?: 'block' | 'bare'): ShellLines {
        this.#capped = atMost === 'block';
        this.#bare = atMost === 'bare';
        this.#launched = true;
        return this.#has = this.#bare ? 'run' : this.#wanted();
    }

    /** The start is settled: a change made meanwhile is applied now. */
    up(): void { this.#up = true; this.sync(); }

    /** The session asks something; the answer is on its way when what this gives back is called. */
    asked(): () => void {
        let open = true;
        this.#open++;
        return () => {
            if (!open) return;
            open = false;
            this.#open--;
            this.sync();
        };
    }

    #wanted(): ShellLines { return !this.#capped && this.#options.setting().answer === 'allow' ? 'run' : 'block'; }

    /** It is known that the process blocks shell lines, so for a call made now they do not run. */
    get blocks(): boolean { return this.#has === 'block'; }

    /** Shell lines must be blocked, and it is not known that they are: nothing gets a yes by itself. */
    get unsure(): boolean { return this.#launched && this.#wanted() === 'block' && this.#has !== 'block'; }

    /** A change failed, and only a new start gives the session its mode. `ended`: by the driver, so there is nothing to wait for. */
    get restart(): { readonly ended: boolean } | null { return this.#failed; }

    now(): ShellLinesNow {
        return { ...this.#options.setting(), mode: this.#wanted(), sure: !this.unsure };
    }

    /** What a call is judged by, once a change to `block` is over. */
    async ready(): Promise<ShellLinesNow> {
        while (this.unsure && this.#failed?.mode !== 'block') {
            this.#up = true;
            this.sync();
            if (this.#flight === null) break;
            await this.#flight.over;
        }
        return this.now();
    }

    /** Whether the session may be given work: not while it should block shell lines and may not. */
    takesWork(): boolean {
        if (!this.unsure && this.#failed?.mode !== 'block') return true;
        this.#waited = true;
        this.sync();
        return false;
    }

    /** The setting may have changed, or a question was answered. */
    sync(): void {
        if (!this.#up || !this.#launched || this.#failed?.mode === 'block') return;
        const mode = this.#wanted();
        if (this.#bare && mode === 'block') return;
        // Back to `block` after a `run` that failed: the next `run` is tried anew.
        if (mode === 'block') this.#failed = null;
        if (this.#flight === null && this.#has === mode) {
            if (this.#waited) { this.#waited = false; this.#options.onChanged?.(); }
            return;
        }
        if (this.#flight?.mode === mode || this.#failed !== null) return;
        if (mode === 'run' && (this.#flight !== null || this.#open > 0)) return;
        clearTimeout(this.#again);
        this.#has = null;
        const flight: { readonly mode: ShellLines; readonly over: Promise<void> } = { mode, over: this.#send(mode).then((failed) => {
            // One that a later change replaced says nothing.
            if (this.#flight !== flight) return;
            this.#flight = null;
            this.#landed(mode, failed);
        }) };
        this.#flight = flight;
    }

    /** Resolves to `undefined` when the session has confirmed it, or to why not. */
    async #send(mode: ShellLines): Promise<ChangeRefusal | undefined> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<ChangeRefusal>((resolve) => { timer = setTimeout(() => { resolve(null); }, this.#options.limitMs ?? SHELL_LINES_CHANGE_MS); });
        try { return await Promise.race([this.#change(mode).then(() => undefined), late]); } catch (error) { return refusalOf(error); } finally { clearTimeout(timer); }
    }

    #landed(mode: ShellLines, failed: ChangeRefusal | undefined): void {
        if (failed === undefined) this.#has = mode;
        else if (mode === 'run' && failed === 'question-open') {
            // It goes on as it was; tried again when the question is answered.
            this.#has = 'block';
            this.#again = setTimeout(() => { this.sync(); }, AGAIN_MS);
            this.#again.unref?.();
            return;
        } else {
            if (mode === 'run' && failed === 'refused') this.#has = 'block';
            this.#failed = { mode, ended: failed === 'no-answer' || (mode === 'block' && failed === 'refused') };
            this.#options.onFailed?.(mode, this.#failed.ended);
            return;
        }
        this.sync();
    }
}

export const BLOCK_FAILED = 'Genie could not switch this agent to its new tool setting while it runs. Genie starts the agent again, on the same conversation, as soon as it is idle and none of its work runs in the background. Until then nothing gets an automatic yes, and new messages wait. Restart the agent to have the setting now.';
export const RUN_FAILED = 'This agent is set to “all tools”, but its running session did not switch over completely: shell commands in the files of its skills and commands still do not run. Everything else works as set. Genie starts the agent again, on the same conversation, when it is idle.';
/** In the chat of the new run. */
export const SETTING_RESTARTED = 'The running session could not take the new tool setting and was ended, so Genie started this agent again on the same conversation, with the setting.';
/** To the model, when that cut its turn. */
export const SETTING_CUT = 'Genie started your session again because this agent’s tool setting changed. Your turn was cut mid-way. Check the state of anything you were changing, then carry on from where you left off.';
/** The same for a session that was ended at once: its turn, or only what ran in the background. */
export const CUT_TURN = 'Genie ended your session at once because what this agent may do without asking has changed, and started it again. Your turn was cut mid-way. What your commands had already done is not undone, and something you had started may still be running. Check that first, then carry on from where you left off.';
export const CUT_BACKGROUND = 'Genie ended your session because what this agent may do without asking has changed, and started it again. What you had running in the background was ended with it. What it had already done is not undone, and some of it may still be running. Check that first, and start it again only if it is still needed.';
/** On a question that would have been a yes at once. */
export const SETTING_UNSURE = 'Genie is still switching this agent to its new tool setting, so it does not say yes to this by itself.';
/** To the model, under "edits only", where nobody is asked. */
export const SETTING_UNSURE_NO = 'Refused for now: this agent’s tool setting changed, and Genie starts the agent again when this turn is over. The person did not refuse it. End the turn, and try this again after that.';
/** prism-acp's mark in a failed call's `_meta`: information for the person, never part of an approval. */
export const META_INPUT_TOO_LONG = 'particle.academy/input_too_long';

/** What was too long: the text that would be executed, in characters, or the whole input of any tool, in bytes. `null`: not said. */
export type TooLong =
    | { readonly limit: 'executed_text' | 'whole_input'; readonly size: number; readonly max: number }
    | { readonly limit: null };

/** A call the driver refused for its length. Read by the driver's mark alone, never from words. */
export function tooLongOf(update: Readonly<Record<string, unknown>>): TooLong | null {
    if (update['sessionUpdate'] !== 'tool_call_update' || update['status'] !== 'failed') return null;
    const fields = (v: unknown): Readonly<Record<string, unknown>> => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : {});
    const { code, limit, size, max } = fields(fields(update['_meta'])[META_INPUT_TOO_LONG]);
    if (code !== 'input_too_long') return null;
    return (limit === 'executed_text' || limit === 'whole_input') && typeof size === 'number' && typeof max === 'number' ? { limit, size, max } : { limit: null };
}

/** To the person, in the chat. */
export function tooLongWords(call: TooLong): string {
    const n = (value: number): string => value.toLocaleString('en-US');
    if (call.limit === null) return 'A call of this agent was refused: its input is too long. Ask the agent to do it in smaller parts.';
    return call.limit === 'executed_text'
        ? `A command of this agent was refused: it is ${n(call.size)} characters long, and at most ${n(call.max)} can be shown to you for a yes. Ask the agent to split it, or to put it in a file and run that file.`
        : `A call of this agent was refused: all it was given is ${n(call.size)} bytes, and at most ${n(call.max)} can be checked. Ask the agent to do it in smaller parts.`;
}
