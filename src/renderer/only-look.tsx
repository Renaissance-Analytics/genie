import type { ReactNode } from 'react';

/** A window that may only look (Tynn #1265). Not built yet: it draws what it is given. */
export function OnlyLookProvider({ children }: { reason: string | null; children: ReactNode }) { return <>{children}</>; }
