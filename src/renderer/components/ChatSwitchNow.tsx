import { Button, Dropdown, Icon } from '@particle-academy/react-fancy';
import { MOVE_NOW_TITLE } from '../../core/account-move.js';
import { HostButton } from './HostButton.js';
import { HostItem, HostMenu } from './HostMenu.js';
import { BAR_ACTION } from './TopBar.js';

/** Under this width of the chat there is no room for the words beside what the agent does: they are in a menu. */
const FOLDS_BELOW = 460;

/** Both start it again on the active account now. `held`: its helpers or its commands hold the move (Tynn #1542). */
const SAYS = {
    follows: { button: 'Switch now', what: 'Restart it on the active account now: what it runs is stopped, and it is told what was cut', hint: 'What it runs is stopped, and it is told what was cut', mark: 'switch-now' },
    held: { button: 'Move now', what: MOVE_NOW_TITLE, hint: 'What it runs is stopped, and it starts that again', mark: 'move-held' },
};

/**
 * SWITCH NOW, for an agent that goes back to an account once it is quiet (Tynn #1428), and MOVE NOW, for one whose helpers hold its move. It stands in the chat's status line, which already says
 * that the agent switches (Tynn #1643: a line of its own under it said the same again). In a narrow chat it is in a menu, under those words whole.
 */
export function ChatSwitchNow({ of, held = false, words, chatWidth, run }: { /** The agent. */ of: string; held?: boolean; words: string; chatWidth: number; run: () => unknown }) {
    const says = held ? SAYS.held : SAYS.follows, ask = { action: 'accounts.move-now' as const, of };
    if (chatWidth >= FOLDS_BELOW) {
        return (
            <HostButton {...ask} size="xs"
                type="button"
                data-action={says.mark}
                title={says.what}
                run={run}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--bg-2)]"
            >
                {says.button}
            </HostButton>
        );
    }
    return (
        <HostMenu asks={[ask]}>{({ busy }) => <Dropdown placement="bottom-end">
            <Dropdown.Trigger>
                <Button size="xs" labelClassName="contents" type="button" data-action="chat-more" aria-label="More for this agent" aria-busy={busy ? true : undefined} title="More" className={`${BAR_ACTION} -my-0.5`}>
                    <Icon name={busy ? 'loader' : 'ellipsis'} size="xs" className={busy ? 'animate-spin' : ''} />
                </Button>
            </Dropdown.Trigger>
            <Dropdown.Items>
                <p data-menu-account="" className="max-w-72 border-b border-[var(--border-1)] px-3 py-1.5 text-[11px] text-[var(--fg-3)]">{words}</p>
                <HostItem {...ask} run={run}>
                    <span {...{ [`data-menu-${says.mark}`]: '' }} className="flex max-w-64 flex-col"><span>{says.button}</span><span className="text-[11px] text-[var(--fg-4)]">{says.hint}</span></span>
                </HostItem>
            </Dropdown.Items>
        </Dropdown>}</HostMenu>
    );
}
