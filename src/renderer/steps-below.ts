import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * How many steps of a plan stand below what is in view over its answers (Tynn #883, #1744). `ref` goes on something in the part that stays.
 * A step that is cut off counts as below; so the last one is in view when nothing is said any more.
 */
export function useStepsBelow(): { ref: RefObject<HTMLParagraphElement | null>; below: number } {
    const ref = useRef<HTMLParagraphElement | null>(null), [below, setBelow] = useState(0);
    // After every drawing: the plan may have other steps than before.
    useLayoutEffect(() => {
        const foot = ref.current?.closest('[data-card-foot]'), plan = foot?.closest('[data-deploy-plan]'), column = foot?.closest('[data-toast-column]');
        if (!foot || !plan || !column) return undefined;
        const look = (): void => {
            const end = foot.getBoundingClientRect().top + 1;
            setBelow([...plan.querySelectorAll('[data-deploy-step]')].filter((step) => step.getBoundingClientRect().bottom > end).length);
        };
        look();
        column.addEventListener('scroll', look, { passive: true });
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
        watch?.observe(column); watch?.observe(plan);
        return () => { column.removeEventListener('scroll', look); watch?.disconnect(); };
    });
    return { ref, below };
}
