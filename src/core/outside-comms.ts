// RED STUB (Tynn #1111): the shape only, so the test fails on its assertions; the rules land with the implementation.
export const OUTSIDE_MAIL_KIND = 'genie/outside_mail';
export const OUTSIDE_EXCHANGE_MS = 60_000;
export interface OutsideMailProps { readonly id: string; readonly from: string; readonly to: string; readonly toAgentId: string; readonly workspaceId: string; readonly station: string; readonly text: string; readonly sentAt: string }
export interface OutsideExchange { readonly id: string; readonly from: string; readonly to: string; readonly station: string; readonly at: number }
export interface OutsideMailTriggerConfig { readonly workspace?: string; readonly agent?: string; readonly from?: string }
export function outsideMailOf(_message: unknown, _recipient: { name: string; workspaceId: string } | null): OutsideMailProps | null { return null; }
export function matchesOutsideMailTrigger(_config: OutsideMailTriggerConfig, _flowWorkspaceId: string, _mail: OutsideMailProps): boolean { return false; }
export function addExchange(list: readonly OutsideExchange[], _ex: OutsideExchange, _now: number): readonly OutsideExchange[] { return list; }
export function liveExchanges(_list: readonly OutsideExchange[], _now: number): readonly OutsideExchange[] { return []; }
