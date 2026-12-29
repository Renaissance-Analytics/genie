import { Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { pressOfFeature } from '../../core/feature-press.js';
import type { ActOutcome, FeatureAction, ToolchainSection } from '../features.js';
import { useOnlyLook } from '../only-look.js';
import { refusalReason } from '../site-actions.js';
import { looksOnOpen } from '../toolchain-view.js';
import { HostButton } from './HostButton.js';

export type AskHost = ((action: FeatureAction) => void) | ((action: FeatureAction) => Promise<ActOutcome>);

/** What is known of the scan itself, beside what it found. */
export interface ToolScan {
    /** `waiting`: about to be asked. `off`: this window may only look, so it asks for nothing. */
    readonly state: 'waiting' | 'off' | 'asking' | 'over';
    /** Why the last one came to nothing, in words. */
    readonly failed: string | null;
    readonly again: () => Promise<ActOutcome>;
}

/**
 * THE PAGES THAT SHOW WHAT IS INSTALLED ASK FOR THE SCAN THEMSELVES (Tynn #1259). Only the Toolchain page did, so Settings,
 * Providers stayed two grey bars until somebody had opened that one; and a scan that failed left either page grey for good.
 */
export function useToolScan(tc: ToolchainSection | null | undefined, onAction: AskHost): ToolScan {
    const looking = useOnlyLook() !== null;
    const asked = useRef(false);
    const [scan, setScan] = useState<Pick<ToolScan, 'state' | 'failed'>>({ state: 'waiting', failed: null });
    const ask = async (): Promise<ActOutcome> => {
        setScan({ state: 'asking', failed: null });
        let answer: ActOutcome;
        try { answer = ((await onAction({ kind: 'toolchain.check' })) as ActOutcome | undefined) ?? { ok: true }; } catch (error) { answer = { ok: false, reason: refusalReason(error) }; }
        setScan({ state: 'over', failed: answer.ok ? null : answer.reason });
        return answer;
    };
    useEffect(() => {
        // Open with a scan six hours old and it reads the newest versions again by itself (Tynn #1241); the host has the last word.
        // With one that is newer, the host looks only for what was not there.
        if (!looking && !asked.current && looksOnOpen(tc, Date.now())) {
            asked.current = true;
            void ask();
        }
    }, [tc, onAction, looking]);
    return { ...scan, ...(looking ? { state: 'off' as const } : {}), again: ask };
}

/** Nothing was found yet: it is being looked for, or it could not be, with why. `children`: what stands there meanwhile. */
export function NoToolScan({ scan, children }: { scan: ToolScan; children?: ReactNode }) {
    if (scan.state === 'off') return <p data-tool-scan="off" className="px-5 py-3 text-sm text-[var(--fg-3)]">Not checked yet</p>;
    if (scan.state !== 'over') {
        return (
            <div data-tool-scan="checking">
                <p role="status" className="flex items-center gap-2 px-5 py-3 text-sm text-[var(--fg-2)]"><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" />Checking what is installed</p>
                {children}
            </div>
        );
    }
    return (
        <div data-tool-scan="failed" className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
            <span className="min-w-0 flex-1 basis-48">
                <b className="font-semibold">Genie could not check what is installed</b>
                <span className="block text-xs [overflow-wrap:anywhere] text-[var(--fg-2)]">{scan.failed ?? 'The check came to no answer.'}</span>
            </span>
            <HostButton type="button" size="sm" color="blue" {...pressOfFeature({ kind: 'toolchain.check' })} data-action="tool-scan-again" run={() => scan.again()}>Check now</HostButton>
        </div>
    );
}
