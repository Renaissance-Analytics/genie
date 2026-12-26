/** Move a native file panel and reflect its location in the route. Over when it is moved, or `refused` was told why not. */
export function moveFilePanel(
    run: () => Promise<void> | undefined,
    moved: () => void,
    refused: (reason: string) => void,
    stillCurrent: () => boolean = () => true,
): Promise<{ readonly moved: boolean }> {
    const failed = (error: unknown): { readonly moved: boolean } => {
        try { console.error('[files] Could not move the file panel.', error); }
        catch { /* A diagnostic reporter failure must not prevent the refusal. */ }
        try { refused('The file panel could not be moved. Try again.'); }
        catch { /* A reporting failure must not escape this window action. */ }
        return { moved: false };
    };
    try {
        const pending = run();
        if (!pending) { refused('File panels can only be moved from this Genie window.'); return Promise.resolve({ moved: false }); }
        return pending.then(() => { if (stillCurrent()) moved(); return { moved: true }; }).catch(failed);
    } catch (error) { return Promise.resolve(failed(error)); }
}
