import { Chart } from '@particle-academy/react-fancy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PULSE_SLOTS, agentPulse, pulseTickMs, type PulseMarkerKind } from '../../core/agent-pulse.js';
import type { TimedEvent } from '../../core/stream-view.js';

/**
 * THE AGENT PULSE (beta.64): the last minute of the agent's work, in the row over it. The model and why it is cheap are in
 * `core/agent-pulse.ts`; this draws it.
 *
 * It is as wide as its place and 20 px high, drawn or not, so nothing moves when an agent starts or stops; a flat line when quiet. The redraw
 * clock is `pulseTickMs`'s decision: none for an idle agent with a quiet minute, none while the window is hidden.
 */

export interface AgentPulseProps {
    rows: readonly TimedEvent[];
    working: boolean;
    now: () => number;
}

const MARKER: Record<PulseMarkerKind, { label: string; className: string }> = {
    edit: { label: 'edit', className: 'bg-[var(--success)]' },
    mail: { label: 'mail', className: 'bg-[var(--primary)]' },
    question: { label: 'question', className: 'bg-[var(--warning)]' },
};

const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function AgentPulse({ rows, working, now }: AgentPulseProps) {
    const [, setTick] = useState(0);
    const pulse = agentPulse(rows, now());
    const every = pulseTickMs(pulse, working, !hidden());

    useEffect(() => {
        if (every === null) return undefined;
        const id = setInterval(() => setTick((t) => (t + 1) % 1_000_000), every);
        return () => clearInterval(id);
    }, [every]);

    // Back from hidden: one redraw, which re-decides the clock.
    useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onVisible = (): void => { if (!hidden()) setTick((t) => (t + 1) % 1_000_000); };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, []);

    // Before it is measured, as wide as it once always was.
    const at = useRef<HTMLSpanElement | null>(null), [width, setWidth] = useState(120);
    useLayoutEffect(() => {
        const el = at.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const measure = (): void => { const w = Math.floor(el.getBoundingClientRect().width); if (w > 0) setWidth(w); };
        measure();
        const sized = new ResizeObserver(measure);
        sized.observe(el);
        return () => sized.disconnect();
    }, []);

    const total = pulse.counts.reduce((a, b) => a + b, 0);
    const state = working ? 'working' : pulse.quiet ? 'quiet' : 'idle';
    return (
        <span
            ref={at}
            data-agent-pulse={state}
            title={pulse.quiet ? 'Nothing in the last minute' : `${total} in the last minute`}
            className={`relative flex h-5 min-w-0 flex-1 items-center overflow-hidden ${working ? 'text-[var(--success)]' : 'text-[var(--fg-4)]'}`}
        >
            {pulse.quiet ? <span className="h-px w-full bg-[var(--border-2)]" /> : <Chart.Sparkline data={[...pulse.counts]} width={width} height={20} min={0} color="currentColor" />}
            {pulse.markers.map((m) => (
                <i
                    key={`${m.slot}:${m.kind}`}
                    data-pulse-marker={m.kind}
                    data-count={m.n}
                    title={m.n > 1 ? `${m.n} ${MARKER[m.kind].label}s` : MARKER[m.kind].label}
                    className={`absolute top-0 size-1 -translate-x-1/2 rounded-full ${MARKER[m.kind].className}`}
                    style={{ left: `${(m.slot / (PULSE_SLOTS - 1)) * 100}%` }}
                />
            ))}
        </span>
    );
}
