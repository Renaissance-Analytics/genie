import { Button, Callout, Icon, Input, MultiSwitch, Select } from '@particle-academy/react-fancy';
import { useRef, useState, type ReactNode } from 'react';
import type { Acted, DeployAct, DeployPage, PagePlace, RulesOf } from '../../core/deploy-page.js';
import { moneyWords } from '../../core/deploy-estimate.js';
import type { Leave, OwnRules, RuleName } from '../../core/deploy-rules.js';
import { fromWords, LEAVE_WORDS, looserWords, ownPlaces, ownWith, ownWithout, placeName, priceWords, ruleAt, ruleLayers, ruleRepos, rulesAgain, rulesPlace, sameRulesOf, typedAmount, valueWords, type RuleAgain, type RuleLayer, type RuleValue } from '../../core/deploy-rules-view.js';
import { momentDay } from '../day.js';
import { useOnlyLook } from '../only-look.js';

/**
 * WHAT MAY BE DEPLOYED WITHOUT THE PERSON (Tynn #883; pictures g1 to g3, picked by the owner, 2026-12-30). For the workspace, a repository or
 * one service; the closest one set holds. A rule that lets agents do more holds only after "Allow it", with what can happen in words; a
 * stricter one holds at once. A switch shows what the host has, never what was only asked for.
 */
const MUTED = 'text-xs text-[var(--fg-3)]';
const LIST = 'divide-y divide-[var(--border-1)] rounded-lg border border-[var(--border-1)]';
const SAY: { value: Leave; label: string }[] = (['alone', 'ask', 'never'] as const).map((value) => ({ value, label: LEAVE_WORDS[value] }));
const KINDS: readonly (readonly [Exclude<RuleName, 'over' | 'notKnown' | 'tidy'>, string, string, string])[] = [
    ['again', 'rocket', 'Deploy again', 'A new version of what is already live'], ['back', 'undo-2', 'Go back to an older version', 'One that was live before'],
    ['first', 'sparkles', 'Deploy for the first time', 'Something that was never live'], ['make', 'plus', 'Make services', 'A new server, database or domain'],
    ['change', 'settings', 'Change services', 'Their size, region or settings'], ['set', 'key-round', 'Set variables', 'Settings and passwords your code reads'],
    ['destroy', 'trash-2', 'Destroy services', 'Also databases, with the data in them'],
];

const NAMES: Readonly<Record<RuleName, string>> = { ...Object.fromEntries(KINDS.map(([rule, , name]) => [rule, name])) as Record<typeof KINDS[number][0], string>, over: 'Over an amount', notKnown: 'When the price is not known', tidy: 'Clean up after a failed deploy' };

/** What was pressed: another value for a rule here, or (`null`) the wider place's again. */
interface Asked { readonly at: RulesOf; readonly rule: RuleName; readonly to: RuleValue | null }

export function DeployRules({ page, start, act, touch = false }: { page: DeployPage; start: RulesOf; act: (act: DeployAct) => Promise<Acted>; touch?: boolean }) {
    const [picked, setPicked] = useState<RulesOf>(start), [asked, setAsked] = useState<Asked | null>(null);
    const [saving, setSaving] = useState<{ readonly at: RulesOf; readonly rule: RuleName | 'managing' } | null>(null), under = useRef(false);
    const [refused, setRefused] = useState<{ readonly at: RulesOf; readonly rule: RuleName | 'managing'; readonly reason: string } | null>(null);
    const [typed, setTyped] = useState<{ readonly amount: string; readonly currency: string } | null>(null);
    /** What the person has still to allow again, of the rules that did not count. */
    const [review, setReview] = useState<readonly RuleAgain[]>([]), [reviewing, setReviewing] = useState<{ readonly one: RuleAgain | null; readonly reason: string | null } | null>(null);
    const looking = useOnlyLook() !== null, size = touch ? 'md' : 'sm', thumb = touch ? 'min-h-11 min-w-11' : '';
    const of = rulesPlace(page, picked), layers = ruleLayers(page, of), place = of.of === 'place' ? page.places.find((one) => one.id === of.placeId) ?? null : null;
    const repos = ruleRepos(page), repo = of.of === 'repo' ? of.repo : place?.repo?.url ?? null, off = saving !== null;
    const go = (to: RulesOf): void => { setPicked(to); setAsked(null); setRefused(null); setTyped(null); };

    const send = async (rule: RuleName | 'managing', what: DeployAct): Promise<void> => {
        if (under.current) return;
        under.current = true; setSaving({ at: of, rule }); setRefused(null);
        const done = await act(what).catch(() => ({ ok: false as const, reason: 'Genie did not answer. Look at what is shown now before you try again.' }));
        under.current = false; setSaving(null); setAsked(null);
        if (!done.ok) setRefused({ at: of, rule, reason: done.reason }); else if (what.do === 'rules' && money !== null && what.own.over?.amount.amount === money.amount && what.own.over.amount.currency === money.currency) setTyped(null);
    };
    const after = (own: OwnRules, { rule, to }: Asked): OwnRules => (to === null ? ownWithout(own, rule) : ownWith(own, rule, to));
    /** Null: it holds at once. */
    const words = (all: readonly RuleLayer[], { rule, to }: Asked): string | null => { const holds = ruleAt(all, rule); return looserWords(rule, holds.now, to ?? holds.wider.value); };
    const change = (all: readonly RuleLayer[], rule: RuleName, to: RuleValue | null): void => {
        const press: Asked = { at: of, rule, to };
        setRefused(null);
        if (words(all, press) !== null) { setAsked(press); return; }
        setAsked(null); void send(rule, { do: 'rules', for: of, was: all.at(-1)!.own, own: after(all.at(-1)!.own, press) });
    };

    const header = <h2 className="text-[15px] font-medium">What may be done without you</h2>;

    /** One press at a time, here as at a rule. */
    const ask = async (one: RuleAgain | null, what: DeployAct): Promise<void> => {
        if (under.current) return;
        const found = page.rulesFound;
        under.current = true; setReviewing({ one, reason: null });
        const done = await act(what).catch(() => ({ ok: false as const, reason: 'Genie did not answer. Look at what is shown now before you try again.' }));
        under.current = false; setReviewing(done.ok ? null : { one, reason: done.reason });
        if (done.ok) setReview((all) => (one !== null ? all.filter((other) => other !== one) : found === null ? all : rulesAgain(page, found)));
    };
    const waiting = reviewing !== null && reviewing.reason === null, notSaved = (one: RuleAgain | null) => (reviewing?.reason != null && reviewing.one === one ? <p role="alert" className="text-xs text-[var(--danger)] [overflow-wrap:anywhere]">Not saved. {reviewing.reason}</p> : null);
    if (layers === null && page.rulesFound !== null) return (
        <Frame>{header}<Callout color="amber" icon={<Icon name="triangle-alert" size="sm" />} data-rules-doubted="">
            <div className="flex flex-col gap-3 text-[13px]">
                <p>{page.rulesWhy === 'stopped' ? 'Genie ended while it was saving a change to these rules, so none of them counts just now.' : 'Genie cannot tell that you set these rules here, so none of them counts.'} Until you have gone through them again, agents ask you for everything.</p>
                {looking ? null : <span><Button type="button" size={size} icon="list-checks" data-action="rules-again" loading={waiting} disabled={waiting} className={thumb} onClick={() => { void ask(null, { do: 'rules-again' }); }}>Go through them again</Button></span>}
                {notSaved(null)}
            </div>
        </Callout></Frame>
    );
    if (layers === null) return (
        <Frame>{header}<Callout color="amber" icon={<Icon name="triangle-alert" size="sm" />} data-rules-unread=""><p className="text-[13px]">{page.rulesWhy === 'keychain' ? 'The keychain does not answer on the computer Genie runs on, so the rules do not count and cannot be changed. Until it does,' : 'Genie cannot read your rules just now, so they cannot be changed. Until it can,'} agents ask you for everything.</p></Callout></Frame>
    );

    const own = layers.at(-1)!.own, said = refused !== null && sameRulesOf(refused.at, of) ? refused : null;
    // Read again at each look: another window may have changed what it would change.
    const waits = asked === null || !sameRulesOf(asked.at, of) ? null : words(layers, asked), mine = waits === null ? null : asked;
    const row = (rule: RuleName, icon: string, what: ReactNode, name: string, means: string | null, list = SAY) => {
        const holds = ruleAt(layers, rule), now: Leave = typeof holds.now === 'string' ? holds.now : holds.now.then;
        const works = saving !== null && saving.rule === rule && sameRulesOf(saving.at, of), asks = mine?.rule === rule, from = fromWords(layers, holds);
        const pick = (leave: Leave): void => { if (leave !== now) change(layers, rule, typeof holds.now === 'string' ? leave : { ...holds.now, then: leave }); };
        const again = holds.here && layers.length > 1;
        return (
            <li key={rule} data-rule={rule} data-holds={now} data-saving={works ? '' : undefined} className="flex flex-col gap-2 px-3 py-2">
                <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
                    <Icon name={icon} size="sm" className="shrink-0 text-[var(--fg-3)]" />
                    <span className="flex min-w-40 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">{what}</span>
                        {means === null ? null : <span className={MUTED}>{means}</span>}
                        {asks ? <span data-rule-from="" className="text-xs font-medium text-[var(--danger)]">Still {valueWords(holds.now)}, until you allow it</span>
                            : from === null ? null : <span data-rule-from="" className={holds.here ? 'text-xs font-medium text-[var(--accent)] [overflow-wrap:anywhere]' : `${MUTED} [overflow-wrap:anywhere]`}>{from}</span>}
                    </span>
                    {looking ? <span className="text-sm text-[var(--fg-2)]">{LEAVE_WORDS[now]}</span> : (
                        <span className="flex items-center justify-end gap-1 @max-[30rem]:w-full @max-[30rem]:flex-row-reverse @max-[30rem]:pl-7">
                            {/* Always as wide, so the switch stays where it is while it saves. */}
                            <span className={`grid shrink-0 place-items-center ${touch ? 'size-11' : 'size-7'}`}>
                                {again ? <Button type="button" size="xs" variant="ghost" icon="rotate-ccw" data-action="rule-wider" aria-label={`Take the wider rule again: ${name}`} title="Take the wider rule again" loading={works} disabled={off} className={thumb} onClick={() => change(layers, rule, null)} />
                                    : works ? <Icon name="loader" size="xs" className="animate-spin" /> : null}
                            </span>
                            <MultiSwitch size={size} list={list} value={now} disabled={off} aria-busy={works} aria-label={name} className={touch ? '[&_button]:min-h-11' : ''} onValueChange={pick} />
                        </span>
                    )}
                </div>
                {asks && !looking ? (
                    <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} data-rule-asks={rule}>
                        <div className="flex flex-wrap items-center gap-3 text-[13px]">
                            <p className="min-w-52 flex-1">{waits}</p>
                            <span className="flex flex-wrap gap-2">
                                <Button type="button" size={size} color="red" data-action="rule-allow" loading={works} disabled={off} className={thumb} onClick={() => { void send(rule, { do: 'rules', for: of, was: own, own: after(own, mine!) }); }}>Allow it</Button>
                                <Button type="button" size={size} data-action="rule-leave" disabled={off} className={thumb} onClick={() => { setAsked(null); setTyped(null); }}>{typeof holds.now === 'string' ? `Leave it at ${LEAVE_WORDS[now]}` : 'Leave it as it is'}</Button>
                            </span>
                        </div>
                    </Callout>
                ) : null}
                {said?.rule === rule ? <p role="alert" data-rule-refused="" className="text-xs text-[var(--danger)] [overflow-wrap:anywhere]">Not saved. {said.reason}</p> : null}
            </li>
        );
    };

    const over = ruleAt(layers, 'over').now, amount = typed ?? over.amount, money = typed === null ? null : typedAmount(typed.amount, typed.currency), price = priceWords(layers);
    const changed = typed !== null && (typed.amount !== over.amount.amount || typed.currency !== over.amount.currency);
    const overWhat = looking ? <>Over {moneyWords(over.amount)}, a month or once</> : <>
        Over
        <span className="w-24"><Input size={size} inputMode="decimal" value={amount.amount} disabled={off} aria-label="Amount" onValueChange={(text) => { setAsked(null); setTyped({ amount: text, currency: amount.currency }); }} /></span>
        <span className="w-16"><Input size={size} maxLength={3} value={amount.currency} disabled={off} aria-label="Currency, three letters" onValueChange={(text) => { setAsked(null); setTyped({ amount: amount.amount, currency: text.toUpperCase() }); }} /></span>
        a month or once
        {changed && mine?.rule !== 'over' ? <Button type="button" size={size} data-action="rule-amount" loading={saving?.rule === 'over'} disabled={off || money === null} className={thumb} onClick={() => { if (money !== null) change(layers, 'over', { amount: money, then: over.then }); }}>Save</Button> : null}
        {changed && money === null ? <span data-amount-wrong="" className="text-xs text-[var(--danger)]">Write it like 25 or 25.50, and the currency like USD.</span> : null}
    </>;

    const without = page.places.filter((one) => one.repo === null), at = of.of === 'workspace' ? 'workspace' : repo === null ? `place:${place!.id}` : `repo:${repo}`;
    const pickFor = (value: string): void => go(value.startsWith('repo:') ? { of: 'repo', repo: value.slice(5) } : value.startsWith('place:') ? { of: 'place', placeId: value.slice(6) } : { of: 'workspace' });
    const has = ownPlaces(page), marked = (one: RulesOf, name: string): string => (has.some((other) => sameRulesOf(other.of, one)) ? `${name} (own rules)` : name);
    const repoName = repo === null ? '' : repos.find((one) => one.url === repo)?.name ?? repo;
    const allow = (one: RuleAgain): void => { const own = ruleLayers(page, one.of)?.at(-1)?.own; if (own !== undefined) void ask(one, { do: 'rules', for: one.of, was: own, own: ownWith(own, one.rule, one.value) }); };
    return (
        <Frame>
            {header}
            {review.length === 0 || looking ? null : (
                <section data-rules-again="" className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">Allow these again?</h3>
                    <ul className={LIST}>{review.map((one) => (
                        <li key={JSON.stringify([one.of, one.rule])} data-rule-again={one.rule} className="flex flex-wrap items-center gap-3 px-3 py-2 text-[13px]">
                            <span className="flex min-w-52 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]"><span className="text-sm">{NAMES[one.rule]}: {valueWords(one.value)}</span><span className={MUTED}>{one.name}</span><span>{one.words}</span>{notSaved(one)}</span>
                            <span className="flex flex-wrap gap-2">
                                <Button type="button" size={size} color="red" data-action="again-allow" loading={waiting && reviewing?.one === one} disabled={off || waiting} className={thumb} onClick={() => allow(one)}>Allow it</Button>
                                <Button type="button" size={size} data-action="again-leave" disabled={off || waiting} className={thumb} onClick={() => setReview((all) => all.filter((other) => other !== one))}>Leave it at {LEAVE_WORDS.ask}</Button>
                            </span>
                        </li>
                    ))}</ul>
                </section>
            )}
            <div className="grid grid-cols-2 gap-3 @max-[30rem]:grid-cols-1">
                <Select size={size} label="For" value={at} onValueChange={pickFor} list={[
                    { value: 'workspace', label: 'The whole workspace' },
                    ...repos.map(({ url, name }) => ({ value: `repo:${url}`, label: marked({ of: 'repo', repo: url }, name) })),
                    ...without.map((one) => ({ value: `place:${one.id}`, label: marked({ of: 'place', placeId: one.id }, placeName(one)) })),
                ]} />
                {repo === null ? null : <Select size={size} label="Service" value={place === null ? '' : place.id} onValueChange={(id) => go(id === '' ? { of: 'repo', repo } : { of: 'place', placeId: id })} list={[
                    { value: '', label: `All of ${repoName}` },
                    ...page.places.filter((one) => one.repo?.url === repo).map((one) => ({ value: one.id, label: marked({ of: 'place', placeId: one.id }, placeName(one)) })),
                ]} />}
            </div>
            {place === null ? null : <Managed place={place} looking={looking} touch={touch} busy={off} works={saving?.rule === 'managing'} refused={said?.rule === 'managing' ? said.reason : null} onStop={() => { void send('managing', { do: 'stop-managing', placeId: place.id }); }} />}
            {of.of === 'workspace' && has.length > 0 ? <div data-own-rules="" className="flex flex-wrap items-center gap-2"><span className={MUTED}>Own rules:</span>{has.map((one) => <Button key={JSON.stringify(one.of)} type="button" size={touch ? 'md' : 'xs'} icon={one.of.of === 'repo' ? 'folder-git-2' : 'rocket'} data-action="open-own-rules" className={thumb} onClick={() => go(one.of)}>{one.name}</Button>)}</div> : null}
            <p className={MUTED}>{of.of === 'workspace' ? 'These hold for every service. A repository or a service can have its own.'
                : of.of === 'repo' ? `What is set for ${repoName} holds here before the workspace. A service can have its own.`
                : repo === null ? 'What is set for this service holds first, then the workspace.' : `What is set for this service holds first, then what ${repoName} says, then the workspace.`}</p>
            <Part title="Agents may"><ul className={LIST}>{KINDS.map(([rule, icon, what, means]) => row(rule, icon, what, what, means, rule === 'destroy' ? SAY.filter(({ value }) => value !== 'alone') : SAY))}</ul></Part>
            <Part title="Whatever it is">
                <p data-rules-stricter="" className={MUTED}>The stricter rule holds. {price === null ? null : <>So “{KINDS.find(([rule]) => rule === price.deed)?.[2]}” {price.leave === 'ask' ? 'still waits for you' : 'is not allowed'} <span className="font-medium text-[var(--fg-2)]">while its price is not known</span>.</>}</p>
                <ul className={LIST}>{row('over', 'gauge', overWhat, 'Over the amount', null)}{row('notKnown', 'circle-help', 'When the price is not known', 'When the price is not known', 'Also when it may be stale.')}</ul>
            </Part>
            <Part title="Genie may"><ul className={LIST}>{row('tidy', 'brush-cleaning', 'Clean up after a failed deploy', 'Clean up after a failed deploy', 'Only what that deploy had made, nothing older', SAY.filter(({ value }) => value !== 'never'))}</ul></Part>
            <Fact icon="lock">Only you can change these rules, no agent can. Genie writes down everything that is done.</Fact>
        </Frame>
    );
}

/** As wide as where it stands: the chat may be beside it. */
const Frame = ({ children }: { children: ReactNode }) => <div data-deploy-rules="" className="@container w-full min-w-0"><div className="flex max-w-3xl flex-col gap-4">{children}</div></div>;
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-2"><h3 className="text-sm font-medium">{title}</h3>{children}</section>;
const Fact = ({ icon, children }: { icon: string; children: ReactNode }) => <p className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name={icon} size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{children}</span></p>;

/** A service that was there before Genie: since when Genie manages it, or that it does not. One that Genie made says nothing here. */
function Managed({ place: { managed, unmanaged }, looking, touch, busy, works, refused, onStop }: { place: PagePlace; looking: boolean; touch: boolean; busy: boolean; works: boolean; refused: string | null; onStop: () => void }) {
    if (managed === null && !unmanaged) return null;
    return (
        <div data-managed={managed === null ? 'no' : 'yes'} className="flex flex-col gap-1">
            {managed === null ? <Fact icon="info">It was there before, and Genie does not manage it. Each change asks you, whatever stands below. “Never” still means never.</Fact> : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Fact icon="info">Managed since {momentDay(managed.since, { year: true })}, by {managed.by}</Fact>
                    {looking ? null : <Button type="button" size={touch ? 'md' : 'xs'} data-action="stop-managing" title="Then each change to it asks you again" loading={works} disabled={busy} className={touch ? 'min-h-11' : ''} onClick={onStop}>Stop managing</Button>}
                </div>
            )}
            {refused === null ? null : <p role="alert" data-rule-refused="" className="text-xs text-[var(--danger)] [overflow-wrap:anywhere]">Not saved. {refused}</p>}
        </div>
    );
}
