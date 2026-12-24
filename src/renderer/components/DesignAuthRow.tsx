import { Badge, Button } from '@particle-academy/react-fancy';
import { Acts } from '../only-look.js';
import type { DesignAuthView } from '../../core/design-auth.js';

/**
 * CLAUDE DESIGN'S AUTHORIZATION (Tynn #480), where the Claude accounts are: the ACTIVE account's, kept per account, so it
 * changes with a switch (Tynn #1161). Whether Claude Code keeps one sign-in per machine or per account is not measured, so the
 * row does not say (Tynn #1165). Its state (Authorized only after the call that needed it succeeded) and one-click Design
 * sign-in, which opens Claude Code as the active account (named here before the click, Tynn #1161) for the person to type /design-login.
 */
export function DesignAuthRow({ design, account, onSignIn }: { design: DesignAuthView; account?: string | undefined; onSignIn?: (() => void) | undefined }) {
    return (
        <div data-design-auth={design.state} className="flex flex-wrap items-center gap-2 border-t border-[var(--border-1)] pt-2 text-xs">
            <span className="font-medium">Claude Design</span>
            <Badge size="sm" variant="soft" color={design.authorized ? 'green' : design.state === 'unknown' ? 'zinc' : 'amber'} data-design-auth-words="">{design.words}</Badge>
            {account ? <span className="min-w-0 truncate text-[var(--fg-3)]" data-design-account={account}>{`Opens with ${account}`}</span> : null}
            <Acts><Button type="button" size="xs" className="ml-auto" data-action="design-sign-in" onClick={() => onSignIn?.()}>Design sign-in</Button></Acts>
        </div>
    );
}
