/**
 * WHAT A PRESS ASKS OF THE HOST (Tynn #1285): every action a button starts there, and how the button says it is under way.
 *
 * - `shows: 'answer'`: the button works from the press until the host answers.
 * - `shows: 'progress'`: the host answers as soon as it has accepted, so the button goes on for as long as the host says the
 *   work is under way (`underWay` on the button).
 * - `again`: safe to press again when no answer came (a check, a refresh, opening something). Anything else stays held: a
 *   second restart, removal or install is not the first one's answer.
 *
 * test/host-actions-1285.test.ts reads the whole renderer: a new button that asks the host for something without being one of these
 * (components/HostButton.tsx, components/HostChoice.tsx) fails it, and it names, by file, those that do not say it yet.
 */
export interface HostAction {
    readonly shows: 'answer' | 'progress';
    readonly again: boolean;
}

const answer: HostAction = { shows: 'answer', again: false };
const check: HostAction = { shows: 'answer', again: true };
const progress: HostAction = { shows: 'progress', again: false };
/** What opens is brought up when it is open already, and what is being installed is not installed twice. */
const opening: HostAction = { shows: 'progress', again: true };

export const HOST_ACTIONS = {
    'deploy.check-account': check,
    'deploy.forget': answer,
    // It makes a plan that waits for the person; nothing is changed at a provider by it (Tynn #883).
    'deploy.plan': answer,
    // Asked again it says that it is there already, or gone: safe (Tynn #1033).
    'agent.app-mcp': check,
    'agent.look-mcp': check,
    'agent.choose-program': check,
    'agent.delete': answer,
    // Its login window is brought up when it is open already.
    'agent.diagnose': check,
    'agent.models': check,
    'agent.mount': answer,
    // What goes and what stays, read before anything is done.
    'agent.preview-delete': check,
    'agent.restart': answer,
    // Tynn answers a second one as it did the first (Tynn #1275).
    'agent.restore': check,
    'agent.settle-delete': check,
    // Set again to the same, it is the same: safe. Shown as saving until the agent has it (components/HostChoice.tsx).
    'agent.setting': check,
    'agent.sign-in': check,
    'agent.start': answer,
    'agent.save-chat': check,
    // Repairs, updates or installs what the start needs, then starts it: minutes, so the host says when it is under way.
    'agent.start-fix': progress,
    'agent.stop': answer,
    'agent.stop-turn': progress,
    'agent.switch-provider': answer,
    'agent.resume-limit': answer,
    'agent.account-retry': answer,
    // Asked again it is "settled already": safe.
    'agent.tynn-setting': check,
    'agent.take-over': opening,
    // Cleared again it is off the list already: safe (Tynn #1481).
    'activity.clear': check,
    // Its program is brought up again when it is open already.
    'file.open-external': check,
    'access.read': check,
    // How much is kept beside the agents' chats (Tynn #1526): set again to the same, it is the same.
    'kept.limit': check,
    'access.new-link': answer,
    // Asked again it is gone at Tynn already, and the list says so: safe.
    'access.end-link': check,
    'access.take-away': check,
    // Each asked again finds it done, and says so: a locked machine stays locked, a removed one is not added twice (Tynn #1293).
    'access.lockMachine': check,
    'access.remove': check,
    // It may open the sign-in in the browser, and goes on until that is done (Tynn #1790).
    'access.add-again': opening,
    'access.open-sign-in': check,
    'access.cancel-add-again': check,
    // The contacts (Tynn #1555). Made twice it is two invitations; accepted twice the second is refused by Tynn, and it is there all the same.
    'contacts.read': check,
    'contacts.invite': answer,
    'contacts.open': check,
    'contacts.accept': check,
    'contacts.decline': check,
    // Taken back, set or cut again it is so already: safe.
    'contacts.withdraw': check,
    'contacts.setting': check,
    'contacts.cut': check,
    // It may wait 45 s for a handoff.
    'agent.unmount': answer,
    'browser.open': check,
    // Each done already is done, and says so: a sign-in that ended, a name that is set, an account that went (Tynn #1285).
    'accounts.cancel-sign-in': check,
    'accounts.dismiss-left': check,
    // An agent that is on its way already is left alone: safe.
    'accounts.move-now': check,
    'accounts.remove': check,
    'accounts.rename': check,
    'accounts.send-code': check,
    'accounts.sign-in': check,
    // What follows a switch, and a plugin's server on the other accounts.
    'accounts.setting': check,
    'accounts.dismiss-offer': answer,
    // Read again it may cost again (Tynn #1205). Answered at once; the reading is under way until its result is there.
    'accounts.read-usage': progress,
    // It costs each time (Tynn #752). Answered at once; under way until the turn has ended.
    'accounts.test': progress,
    'accounts.switch': answer,
    // Asked again it is a second account with that key (Tynn #1452).
    'accounts.keep-key': answer,
    // Asked again it puts the same key where the first one did: safe.
    'accounts.replace-key': check,
    'accounts.check-key': check,
    // An account that is let go already stays so: safe (Tynn #1643).
    'accounts.resume-limit': check,
    'accounts.open-sign-in': check,
    // Under way until the program is there; pressed again meanwhile it is the same install.
    'accounts.install-program': opening,
    // Asked again it finds what the first one wrote (Tynn #1462).
    'accounts.set-up-profile': check,
    // An entry of a .codex/config.toml that Genie switched off (Tynn #1246).
    // Asked again it is "back already", and nothing is written: safe.
    'codex.put-back': check,
    // One of FeatureAction (core/feature-press.ts): `of` is its kind and a mark of which one.
    'feature.act': check,
    // ...one that may not run twice: a second install, run or restart is not the first one's answer.
    'feature.once': answer,
    // Its own window, brought up when it is open already.
    'files.bring-back': check,
    'files.window': check,
    'files.read-git': check,
    // Put back once, a second one finds nothing to put back, and says so.
    'files.revert': check,
    // Written already, the file holds what is asked, and that is as good as saved.
    'files.save': check,
    'files.show-diff': check,
    'flow.open': check,
    'flow.stop': answer,
    'github.open': check,
    // The list of hosts, in a window of its own: a second press while one goes on is that one.
    'host-directory.add-host': check,
    'host-directory.open-log': check,
    'host-directory.start': check,
    // Thrown away already, it is.
    'marketplace.discard': check,
    // The host takes one at a time, and lists it for as long as it downloads or installs.
    'marketplace.install': check,
    // Asked again it names the same mail, or counts it again (Tynn #1431).
    'mail.whose': check,
    'mail.delete': check,
    'mail.read-all': check,
    'mail.keep': check,
    'mail.save': check,
    // The person picks files on the host's disk, and the host is told which.
    'inbox.attach': check,
    'mcp.retry': progress,
    // One that is no longer waiting is not discarded twice.
    // Asked again it is pinned already, or off already (Tynn #1611).
    'pin.message': check,
    'pin.off': check,
    'pin.back': check,
    'queue.discard': check,
    'queue.send-all': progress,
    'repo.locate': check,
    // Set again to the same, it is the same. `of` is the setting's key.
    'setting.save': check,
    // Asked again with the same folder it is there already: safe.
    'workspace.locate': check,
    // A shell in the workspace, in a window of its own. One more is only one more.
    'terminal.open': check,
    // A site out of its panel, and back: out or back already, it is. In the person's own browser it opens once more.
    'site.open-yours': check,
    'site.pop-back': check,
    'site.pop-out': check,
    'tynn.recheck': check,
    'update.check': check,
    'update.download': progress,
    'update.force': progress,
    'update.install': progress,
    'update.open-launcher': check,
    'whats-new.open': check,
    // The host refuses a second one: its folder is there by then, or its name is taken.
    'workspace.add': check,
    // Reads the folder, and writes nothing.
    'workspace.read-source': check,
    // A second one would ask every agent there for a handoff again.
    'workspace.hibernate': answer,
    // The host refuses a second move while one runs, and a second cancel changes nothing.
    'workspace.move': check,
    'workspace.move-cancel': check,
    'workspace.move-check': check,
    'workspace.remove': answer,
    'workspace.remove-repo': check,
    // Set again to the same, it is the same.
    'workspace.setting': check,
    'workspace.unlock-repo': check,
    'workspace.wake': check,
} as const satisfies Record<string, HostAction>;

export type HostActionName = keyof typeof HOST_ACTIONS;

/** An update's step, by the name its button carries (core/deck.ts SignalAction). */
export const updateAction = (step: string | undefined): HostActionName => (step === 'update-check' ? 'update.check' : step === 'launcher-updates' ? 'update.open-launcher' : step === 'update-install' ? 'update.install' : 'update.download');
