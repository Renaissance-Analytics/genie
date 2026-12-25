import { memo, useInsertionEffect, useRef, type ComponentType, type FunctionComponent, type ReactElement } from 'react';
import { share } from '../core/share.js';

/**
 * A VIEW THAT DRAWS WHEN WHAT IT SHOWS CHANGED (genie#1340).
 *
 * The Shell re-renders on every estate push — twenty a second while any agent works — and hands each view props built
 * afresh: inline handlers, objects looked up in the new snapshot, `{ kind: 'here' }` literals. `memo` alone compares those
 * by identity and so never skips. Measured on omarchy-test with eleven agents streaming, the Agent view drew again for
 * every push of every agent, and react-fancy's VirtualList measured every visible row each time.
 *
 * At this boundary:
 *  - every FUNCTION prop, and every function member of a plain-object prop (`ops.onRestart`), is handed down as a stable
 *    proxy that calls the LATEST one. A handler is behaviour, not data: which closure is current must not redraw a view,
 *    and the view must never call a stale one. The latest props are recorded in an insertion effect, so a handler called
 *    from any layout or passive effect of the commit, or from an event after it, reaches the props of that commit;
 *  - every other prop is shared structurally with the last one handed down (core/share.ts): equal content keeps its
 *    identity, so `memo`'s shallow compare sees what actually changed — and so do the view's own effects and memos.
 *
 * A function prop is therefore never a way to make the view draw: a render prop whose OUTPUT depends on data would go
 * stale (Tynn #1230: the Agent view took one, and its bar went missing). Hand such a view the data instead:
 * `stableView` does not take a view with one, and the typecheck names the prop (`DrawnByAFunction`).
 */
type Fn = (...args: unknown[]) => unknown;

function isPlainObject(v: unknown): v is Record<string, unknown> {
    if (v === null || typeof v !== 'object' || Array.isArray(v) || '$$typeof' in v) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

/** The props to hand a memoised view, and the latest props its handlers reach. One per mounted view. */
export class StableProps<P extends object> {
    #latest: P | null = null;
    #last: P | null = null;
    readonly #proxies = new Map<string, Fn>();

    /** What the memoised view is given for `props`: handlers as stable proxies, data shared with the last call. */
    pass(props: P): P {
        // Until the first commit the handlers reach the props of the first render.
        this.#latest ??= props;
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(props)) {
            if (typeof value === 'function') {
                out[key] = this.#proxy([key]);
            } else if (isPlainObject(value) && Object.values(value).some((m) => typeof m === 'function')) {
                const inner: Record<string, unknown> = {};
                for (const [member, m] of Object.entries(value)) inner[member] = typeof m === 'function' ? this.#proxy([key, member]) : m;
                out[key] = inner;
            } else {
                out[key] = value;
            }
        }
        const shared = share(this.#last, out as P);
        this.#last = shared;
        return shared;
    }

    /** These props are on screen: from now on every handler calls theirs. */
    commit(props: P): void {
        this.#latest = props;
    }

    #proxy(path: readonly string[]): Fn {
        const key = path.join('\u0000');
        let proxy = this.#proxies.get(key);
        if (!proxy) {
            proxy = (...args: unknown[]): unknown => {
                let target: unknown = this.#latest;
                for (const step of path) target = target === null || target === undefined ? undefined : (target as Record<string, unknown>)[step];
                return typeof target === 'function' ? (target as Fn)(...args) : undefined;
            };
            this.#proxies.set(key, proxy);
        }
        return proxy;
    }
}

/**
 * `value`, as the same object as last render's while it is EQUAL to it (core/share.ts) — for a value a context hands to
 * every consumer: a new-but-equal value would redraw each of them, memoised or not.
 */
export function useShared<T>(value: T): T {
    const last = useRef<T>(value);
    const shared = share(last.current, value);
    last.current = shared;
    return shared;
}

/**
 * `true` for a function that may answer with something drawn: a React element fits what it returns. One that answers `unknown` is a
 * handler whose answer is handed on (a HostButton's `run`): React's types do not let what it returns be drawn. `any` they do.
 */
type Draws<F> = F extends (...args: never[]) => infer Out ? (unknown extends Out ? (0 extends 1 & Out ? true : never) : [ReactElement] extends [Out] ? true : never) : never;
/** The members of an object prop that draw; a function, a list and an element handed over as it is have none. */
type DrawingMembers<V> = V extends ((...args: never[]) => unknown) | readonly unknown[] | ReactElement ? never
    : V extends object ? { [M in keyof V]-?: [Draws<NonNullable<V[M]>>] extends [never] ? never : M }[keyof V] : never;
/**
 * The props of `P` that are functions answering with what is drawn, themselves or one of their members: the ones handed on as
 * stable proxies above, whose drawing would be an old one. It goes by the declared type, so it cannot see a function that
 * answers with plain data the view reads while it draws.
 */
export type DrawnByAFunction<P> = { [K in keyof P]-?: [Draws<NonNullable<P[K]>>, DrawingMembers<NonNullable<P[K]>>] extends [never, never] ? never : K }[keyof P];

/** `Inner`, drawn only when a prop it shows changed (see above). */
export function stableView<P extends object>(Inner: ComponentType<P>, name: [DrawnByAFunction<P>] extends [never] ? string : { readonly handItTheDataInsteadOf: DrawnByAFunction<P> }): FunctionComponent<P> {
    const Memo = memo(Inner) as unknown as ComponentType<P>;
    function Stable(props: P) {
        const keep = useRef<StableProps<P> | null>(null);
        keep.current ??= new StableProps<P>();
        const passed = keep.current.pass(props);
        const stable = keep.current;
        useInsertionEffect(() => { stable.commit(props); });
        return <Memo {...passed} />;
    }
    Stable.displayName = String(name);
    return Stable;
}
