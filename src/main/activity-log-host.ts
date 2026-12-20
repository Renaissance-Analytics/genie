import type { AlertSnapshot } from '../core/alert-diff.js';
import { type ActivityScope, type ActivitySee } from '../core/activity-log.js';
import { ACTIVITY_LOG_METHODS, type ActivityLogMethod, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import type { CueAction, CueAgent, NewCue, SoundCue } from '../core/sound-cues.js';
import type { ToolStatus } from '../core/toolchain.js';

export { ACTIVITY_LOG_METHODS, type ActivityLogMethod };

/** Where genie-host keeps its activity log: beside its other notices, under Genie's home (data-root.ts). */
export const ACTIVITY_LOG_FILE = 'activity-log.json';

export class ActivityLogStore {
    static async open(_file: string, _options: { now?: () => number; log?: (line: string) => void } = {}): Promise<ActivityLogStore> {
        return new ActivityLogStore();
    }

    add(_cue: NewCue): boolean { return false; }
    see(_person: string, _what: ActivitySee, _scope: ActivityScope = null): boolean { return false; }
    cuesFor(_person: string, _scope: ActivityScope = null): SoundCue[] { return []; }
    onChange(_listener: () => void): () => void { return () => {}; }
    flushed(): Promise<void> { return Promise.resolve(); }
}

/** What the protocol answers read and change, for the caller its context names. */
export interface ActivityLogPort {
    list(context?: CallContext): SoundCue[] | null;
    see(what: ActivitySee, context?: CallContext): boolean;
    probe?(input: unknown, context?: CallContext): boolean;
}

export function activityLogPortOf(_store: ActivityLogStore, _probe?: (input: unknown) => boolean): ActivityLogPort {
    return { list: () => null, see: () => false };
}

export function isActivityLogMethod(method: string): method is ActivityLogMethod {
    return (ACTIVITY_LOG_METHODS as readonly string[]).includes(method);
}

export async function answerActivityLog(_port: ActivityLogPort | undefined, _method: ActivityLogMethod, _args: readonly unknown[], _context?: CallContext): Promise<unknown> {
    return null;
}

export function activityLogOwnAnswers(_port: ActivityLogPort | (() => ActivityLogPort | null)): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return {};
}

export interface ActivityRecorderPorts {
    readonly store: Pick<ActivityLogStore, 'add'>;
    /** genie-host's settings now: which sound rows are set to a sound (a row set to None is not cued). */
    readonly settings: () => Readonly<Record<string, unknown>>;
    /** An agent as it is NOW: its name, workspace, its last answer's first line and its plan's step (the event's context). */
    readonly agent: (agentId: string) => CueAgent | undefined;
    readonly now?: () => number;
    readonly id?: () => string;
    /** Run after what the event is about has landed (a microtask: the plan row is pushed after its action is said). */
    readonly later?: (run: () => void) => void;
}

export class ActivityRecorder {
    constructor(_ports: ActivityRecorderPorts) {}
    snapshot(_snapshot: AlertSnapshot): void {}
    toolchain(_tools: readonly ToolStatus[]): void {}
    action(_action: CueAction): void {}
    engineCallback(_callback: { readonly name: string } & Record<string, unknown>): void {}
    probe(_input: unknown): boolean { return false; }
}
