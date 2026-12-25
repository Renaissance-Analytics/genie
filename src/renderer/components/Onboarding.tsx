import { Button, Icon } from '@particle-academy/react-fancy';
import { OnlyLookLine, useOnlyLook } from '../only-look.js';
import { onboardingPlan, type OnboardingState } from '../../core/settings.js';

/**
 * ONBOARDING (§6.9) — two steps, two decisions: pick a folder, meet an agent. Everything else is a
 * LINE with a route to fix it, never a gate: no provider, no GitHub, no Tynn are reported and
 * clickable, and none of them stops the steps. When both steps are done this renders NOTHING — the
 * Dashboard is the screen, and an onboarding frame over a working estate would be a breadcrumb.
 */

export interface OnboardingProps {
    readonly state: OnboardingState;
    readonly onAddWorkspace: (() => void) | undefined;
    /** The other source (§6.1): clone a git URL into a folder you pick, plan first. */
    readonly onAddWorkspaceFromGit?: (() => void) | undefined;
    /** The third source (§6.1): offered only while signed in to Tynn — a door onto "sign in first" is a gate. */
    readonly onAddWorkspaceFromTynn?: (() => void) | undefined;
    readonly onAddAgent: () => void;
    readonly onNavigate: (route: string) => void;
}

export function Onboarding({ state, onAddWorkspace, onAddWorkspaceFromGit, onAddWorkspaceFromTynn, onAddAgent, onNavigate }: OnboardingProps) {
    const looking = useOnlyLook() !== null;
    const plan = onboardingPlan(state);
    if (plan.done) return null;
    const folderDone = state.workspaces > 0;
    const steps = [
        { id: 'pick-folder' as const, label: 'Pick a folder to work in', done: folderDone, active: !folderDone, action: onAddWorkspace, button: 'Pick a folder' },
        { id: 'meet-agent' as const, label: 'Meet your first agent', done: state.agents > 0, active: folderDone && state.agents === 0, action: onAddAgent, button: 'Add an agent' },
    ];

    return (
        <section data-onboarding className="mx-auto flex max-w-xl flex-col gap-4 p-7">
            <h2 className="text-lg font-semibold tracking-tight">Two steps to a working agent</h2>
            <ol className="flex flex-col gap-2">
                {steps.map((s, i) => (
                    <li key={s.id} data-step={s.id} data-active={s.active ? 'true' : 'false'} data-done={s.done ? 'true' : 'false'} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--border-1)] px-4 py-3 ${s.active ? 'bg-[var(--bg-1)]' : 'opacity-70'}`}>
                        <span className="font-mono text-xs text-[var(--fg-4)]">{i + 1}</span>
                        {/* It keeps room for its words: where the buttons would leave less, they go under it together (Tynn #1306). */}
                        <span className="min-w-0 flex-1 basis-40 text-sm">{s.label}</span>
                        <span className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
                        {s.done ? <Icon name="check" size="xs" /> : looking ? null : (
                            <Button size="xs" type="button" disabled={!s.active} onClick={s.action} className="whitespace-nowrap rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px] disabled:opacity-50">
                                {s.button}
                            </Button>
                        )}
                        {s.id === 'pick-folder' && !s.done && !looking && onAddWorkspaceFromTynn && state.tynnSignedIn === true ? (
                            <Button size="xs" type="button" data-action="add-from-tynn" onClick={onAddWorkspaceFromTynn} className="whitespace-nowrap rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]">From Tynn</Button>
                        ) : null}
                        {s.id === 'pick-folder' && !s.done && !looking && onAddWorkspaceFromGit ? (
                            <Button size="xs" type="button" data-action="add-from-git" onClick={onAddWorkspaceFromGit} className="whitespace-nowrap rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]">From a git URL</Button>
                        ) : null}
                        </span>
                    </li>
                ))}
            </ol>
            <OnlyLookLine />
            {plan.lines.length > 0 ? (
                <ul className="flex flex-col gap-1 text-sm text-[var(--fg-3)]">
                    {plan.lines.map((l) => (
                        <li key={l.id} data-line={l.id} className="flex items-center gap-2">
                            <span className="flex-1">{l.label}</span>
                            <Button size="xs" type="button" data-route={l.route} onClick={() => onNavigate(l.route)} className="text-[13px] underline-offset-2">Fix</Button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </section>
    );
}
