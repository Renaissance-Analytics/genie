import type { ReactNode } from 'react';

/** Where a tab kept by {@link KeptTabs} is drawn. */
export function KeptPlace(_: { readonly id: string }): ReactNode {
    return null;
}

/** Keeps a tab's page while the person is elsewhere. */
export function KeptTabs({ children }: { readonly keep: (id: string) => boolean; readonly draw: (id: string) => ReactNode; readonly children: ReactNode }): ReactNode {
    return children;
}
