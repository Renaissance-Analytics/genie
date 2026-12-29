import { Fragment, useState } from 'react';
import { Button, Dropdown, Icon, Modal } from '@particle-academy/react-fancy';
import { pressOfFeature } from '../../core/feature-press.js';
import { HostButton, type HostAsk } from './HostButton.js';
import { HostMenu, type MenuStart } from './HostMenu.js';
import type { RowAction, RowConfirm } from './hosting-rows.js';

/**
 * A ROW'S "⋯" MENU AND ITS ICON BUTTONS (Tynn #708). The row's primary actions are icon buttons named by their label (an
 * accessible name and a tooltip); every other action waits in this menu, the destructive ones last and red. A destructive
 * entry asks first, in a dialog that says what it does; pressing the entry sends nothing. What an entry asked of the host works at the
 * menu's button once the menu is closed, which says why not as well (Tynn #1285). All controls are react-fancy's Button.
 */

/** The press an action is: that of the last thing it sends, which is what it is for. `null`: it asks nothing of the host. */
export function askOf(action: RowAction): HostAsk | null {
    const last = action.acts.at(-1);
    return last === undefined ? null : pressOfFeature(last);
}

/** One primary action: an icon-only circle button. It works from the press until the host answers; `loading` spins it anyway. */
export function RowIconButton({ action, onRun, disabled = false, loading = false, ...rest }: { action: RowAction; onRun: (a: RowAction) => unknown; disabled?: boolean; loading?: boolean } & Record<`data-${string}`, string>) {
    const ask = askOf(action);
    const look = { type: 'button' as const, variant: 'circle' as const, size: 'sm' as const, icon: action.icon, ...(action.danger ? { color: 'red' as const } : {}), 'aria-label': action.label, title: action.label, disabled: disabled || action.disabled === true, ...rest };
    return ask === null ? <Button {...look} loading={loading} onClick={() => onRun(action)} /> : <HostButton {...look} {...ask} underWay={loading} run={() => onRun(action)} />;
}

export function RowMenu({ items, onRun, asks, label = 'More actions', disabled = false, loading = false }: { items: readonly RowAction[]; onRun: (a: RowAction) => unknown; /** The press an entry is, by its id, where it sends no feature action of its own. */ asks?: Readonly<Record<string, HostAsk>> | undefined; label?: string; disabled?: boolean; loading?: boolean }) {
    const [asking, setAsking] = useState<(RowAction & { confirm: RowConfirm; start: MenuStart | null }) | null>(null);
    const askFor = (item: RowAction): HostAsk | null => asks?.[item.id] ?? askOf(item);
    const all = items.flatMap((item) => askFor(item) ?? []);
    if (items.length === 0) return null;
    const run = (item: RowAction, start: MenuStart | null) => { const ask = askFor(item); if (ask && start) start(ask, () => onRun(item)); else onRun(item); };
    const menu = (busy: boolean, start: MenuStart | null) => (
            <Dropdown placement="bottom-end">
                <Dropdown.Trigger>
                    <Button type="button" variant="circle" size="sm" icon="ellipsis" aria-label={label} title={label} disabled={disabled || busy} loading={loading || busy} aria-busy={busy ? true : undefined} data-row-menu="" />
                </Dropdown.Trigger>
                <Dropdown.Items>
                    {items.map((item, n) => (
                        <Fragment key={item.id}>
                            {item.danger && n > 0 && !items[n - 1]!.danger ? <Dropdown.Separator /> : null}
                            <Dropdown.Item
                                {...(item.danger ? { danger: true } : {})}
                                disabled={item.disabled === true}
                                onClick={() => (typeof item.confirm === 'object' ? setAsking({ ...item, confirm: item.confirm, start }) : run(item, start))}
                            >
                                <span data-row-item={item.id} className="flex items-center gap-2 whitespace-nowrap"><Icon name={item.icon} size="sm" />{item.label}</span>
                            </Dropdown.Item>
                        </Fragment>
                    ))}
                </Dropdown.Items>
            </Dropdown>
    );
    return (
        <>
            {all.length === 0 ? menu(false, null) : <HostMenu asks={all}>{({ busy, start }) => menu(busy, start)}</HostMenu>}
            <Modal open={asking !== null} onClose={() => setAsking(null)} size="sm">
                <Modal.Header>{asking?.confirm.title ?? ''}</Modal.Header>
                <Modal.Body><p data-row-confirm="" className="text-sm">{asking?.confirm.body ?? ''}</p></Modal.Body>
                <Modal.Footer>
                    <Button type="button" onClick={() => setAsking(null)}>Cancel</Button>
                    <Button type="button" color="red" data-row-confirm-yes="" onClick={() => { const a = asking; setAsking(null); if (a) run(a, a.start); }}>{asking?.confirm.confirmLabel ?? 'Confirm'}</Button>
                </Modal.Footer>
            </Modal>
        </>
    );
}
