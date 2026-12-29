import { useEffect } from 'react';
import type { ToolchainSection } from './features.js';
import { runningHeard } from './toolchain-view.js';

/** The window's, on every page: when it heard of what runs is noted as it comes, so a page opened later counts on from there (Tynn #1369). */
export function useRunningHeard(running: ToolchainSection['running'] | undefined): void {
    useEffect(() => { if (running) runningHeard(running); }, [running]);
}
