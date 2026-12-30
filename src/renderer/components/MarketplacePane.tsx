import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, Input, Modal, Skeleton, Table, Toast, useToast } from '@particle-academy/react-fancy';
import type { MarketplaceApi, MarketplaceReview, MarketplaceRow } from '../../core/marketplace.js';
import { marketplacePress } from '../../core/feature-press.js';
import type { PluginCapabilities } from '../../core/plugins.js';
import { HostButton } from './HostButton.js';

function Permissions({ capabilities }: { capabilities: PluginCapabilities }) {
    return <Table aria-label="Package permissions">
        <Table.Head><Table.Row><Table.Column label="Access" /><Table.Column label="Requested permissions" /></Table.Row></Table.Head>
        <Table.Body>
            <Table.Row><Table.Cell>Workspace files</Table.Cell><Table.Cell>{capabilities.fs ? capabilities.fs.extensions.join(', ') || 'No file extensions' : 'None'}</Table.Cell></Table.Row>
            <Table.Row><Table.Cell>Network hosts</Table.Cell><Table.Cell>{capabilities.network.hosts.join(', ') || 'None'}</Table.Cell></Table.Row>
            <Table.Row><Table.Cell>Genie APIs</Table.Cell><Table.Cell>{capabilities.genieApi.join(', ') || 'None'}</Table.Cell></Table.Row>
        </Table.Body>
    </Table>;
}

/** B8 owns the Settings tabs. This pane needs only its host API and can live in that Marketplace slot. */
export function MarketplacePane({ api }: { api: MarketplaceApi }) {
    return <Toast.Provider><MarketplaceContent api={api} /></Toast.Provider>;
}

function MarketplaceContent({ api }: { api: MarketplaceApi }) {
    const [query, setQuery] = useState('');
    const [rows, setRows] = useState<readonly MarketplaceRow[]>([]);
    const [cursor, setCursor] = useState<string | null>(null);
    /** Which button asked for the list; `first`: none, the page did. `null`: nothing is asked. */
    const [asking, setAsking] = useState<'first' | 'search' | 'more' | 'retry' | null>('first');
    const loading = asking !== null;
    const [browseError, setBrowseError] = useState<string | null>(null);
    const [phase, setPhase] = useState<'idle' | 'preparing' | 'review' | 'installing' | 'success' | 'error'>('idle');
    const [selected, setSelected] = useState<MarketplaceRow | null>(null);
    const [review, setReview] = useState<MarketplaceReview | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const mounted = useRef(false), occupied = useRef(false), sequence = useRef(0);
    const currentReview = useRef<MarketplaceReview | null>(null), searched = useRef('');
    const { toast } = useToast();
    const reason = (error: unknown): string => error instanceof Error ? error.message : String(error);

    async function browse(by: 'first' | 'search' | 'more' | 'retry', term: string, after?: string): Promise<void> {
        const request = ++sequence.current; searched.current = term; setAsking(by);
        // Why it failed stays beside Retry until that has its answer.
        if (by !== 'retry') setBrowseError(null);
        try {
            const result = after ? await api.search(term, after) : await api.search(term);
            if (!mounted.current || request !== sequence.current) return;
            setRows(previous => after ? [...previous, ...result.packages.filter(row => !previous.some(old => old.id === row.id))] : result.packages);
            setCursor(result.nextCursor); setBrowseError(null);
        } catch (error) { if (mounted.current && request === sequence.current) setBrowseError(reason(error)); }
        finally { if (mounted.current && request === sequence.current) setAsking(null); }
    }
    useEffect(() => {
        mounted.current = true; void browse('first', '');
        return () => { mounted.current = false; sequence.current++; const staged = currentReview.current; if (staged) void api.discard(staged.token).catch(() => {}); };
    }, [api]);

    function failed(error: unknown): void {
        occupied.current = false;
        if (!mounted.current) return;
        const text = reason(error); setPhase('error'); setMessage(text); setReview(null); currentReview.current = null;
        toast({ title: 'Package could not be installed', description: text, variant: 'error' });
    }
    async function install(staged: MarketplaceReview, consent: boolean): Promise<void> {
        occupied.current = true;
        if (mounted.current) { setPhase('installing'); setReview(null); }
        currentReview.current = null;
        try {
            const result = await api.install(staged.token, consent);
            occupied.current = false;
            if (!mounted.current) return;
            const text = `${staged.manifest.name} ${result.version} ${staged.installedVersion ? 'updated' : 'installed'}.`;
            setRows(previous => previous.map(row => row.id === result.id ? { ...row, installedVersion: result.version, updateAvailable: false } : row));
            setPhase('success'); setMessage(text); toast({ title: text, variant: 'success' });
        } catch (error) { void api.discard(staged.token).catch(() => {}); failed(error); }
    }
    async function prepare(row: MarketplaceRow): Promise<void> {
        if (occupied.current) return;
        occupied.current = true; setSelected(row); setPhase('preparing'); setMessage(null); setReview(null);
        try {
            const staged = await api.prepare(row.id, row.version.version);
            if (!mounted.current) { occupied.current = false; await api.discard(staged.token); return; }
            if (staged.needsConsent) { currentReview.current = staged; setReview(staged); setPhase('review'); }
            else await install(staged, false);
        } catch (error) { failed(error); }
    }
    function closeReview(): void {
        currentReview.current = null; occupied.current = false;
        if (mounted.current) { setReview(null); setPhase('idle'); }
    }
    /** Cancel: the review closes once its download is gone; why it is not is said at the button. */
    async function cancel(): Promise<void> {
        const staged = currentReview.current; if (!staged) return;
        await api.discard(staged.token);
        if (currentReview.current === staged) closeReview();
    }
    /** Its x, or Escape: closed at once. The host throws away a review nobody comes back to by itself. */
    function leave(): void {
        const staged = currentReview.current; if (!staged) return;
        closeReview();
        void api.discard(staged.token).catch(() => {});
    }
    const busy = phase === 'preparing' || phase === 'review' || phase === 'installing';
    return <section className="space-y-4" aria-label="Plugin Marketplace">
        <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void browse('search', query); }}>
            <div className="min-w-0 flex-1"><Input data-marketplace-search type="search" label="Search the Marketplace" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} /></div>
            <Button type="submit" data-marketplace-action="search" loading={asking === 'search'} disabled={loading}>Search</Button>
        </form>
        {loading && <div role="status" aria-label="Loading packages"><Skeleton shape="text" width="70%" /><Skeleton shape="text" width="50%" /></div>}
        {browseError && <div role="alert" className="space-y-2"><p>{browseError}</p><Button data-marketplace-action="retry-search" loading={asking === 'retry'} disabled={loading} onClick={() => void browse('retry', searched.current)}>Retry</Button></div>}
        {phase === 'preparing' || phase === 'installing' ? <p data-marketplace-progress role="status">{phase === 'preparing' ? 'Downloading and verifying the package for review…' : `Installing ${selected?.name ?? 'package'}…`}</p> : null}
        {message && <div role={phase === 'error' ? 'alert' : 'status'} className="space-y-2"><p>{message}</p>{phase === 'error' && selected && <HostButton {...marketplacePress(selected.id)} data-marketplace-action="retry" run={() => prepare(selected)}>Retry</HostButton>}</div>}
        {!loading && !browseError && rows.length === 0 && <p>No packages found.</p>}
        {rows.map(row => <div key={row.id} data-marketplace-row={row.id}><Card size="sm">
            <Card.Header><div className="flex flex-wrap items-center gap-2"><strong>{row.name}</strong><Badge>{row.version.version}</Badge>{row.installedVersion && <Badge>Installed {row.installedVersion}</Badge>}</div><p>{row.publisher.name} · Verified by Tynn ({row.publisher.verification.identity})</p></Card.Header>
            <Card.Body><Permissions capabilities={row.version.permissions} /></Card.Body>
            <Card.Footer><HostButton {...marketplacePress(row.id)} data-marketplace-action={row.installedVersion ? 'update' : 'install'} disabled={busy || (!!row.installedVersion && !row.updateAvailable)} run={() => prepare(row)}>{row.installedVersion ? row.updateAvailable ? 'Update' : 'Installed' : 'Install'}</HostButton></Card.Footer>
        </Card></div>)}
        {cursor && <Button data-marketplace-action="more" loading={asking === 'more'} disabled={loading} onClick={() => void browse('more', searched.current, cursor)}>Load more</Button>}
        <Modal open={phase === 'review' && review !== null} onClose={leave} size="lg">
            <Modal.Header>{review?.installedVersion ? 'Review update permissions' : 'Review package installation'}</Modal.Header>
            <Modal.Body>{review && <div data-marketplace-review className="space-y-4">
                <p>{review.manifest.name} {review.manifest.version} · Signed by {review.package.publisher.name}</p>
                <p>{review.installedVersion ? 'This update requests additional permissions. Review them before continuing.' : 'Allow this package to use the permissions below and run these commands?'}</p>
                <Permissions capabilities={review.manifest.capabilities} />
                <Table aria-label="Package commands"><Table.Head><Table.Row><Table.Column label="Tool" /><Table.Column label="Command module" /><Table.Column label="Process" /></Table.Row></Table.Head><Table.Body>{review.manifest.mcpTools.map((tool, index) => <Table.Row key={`${tool.name}-${index}`}><Table.Cell>{tool.name}</Table.Cell><Table.Cell><code>{tool.run}</code></Table.Cell><Table.Cell>{tool.process}</Table.Cell></Table.Row>)}</Table.Body></Table>
                {review.manifest.mcpTools.length === 0 && <p>This package declares no commands.</p>}
            </div>}</Modal.Body>
            <Modal.Footer>{review && <><HostButton action="marketplace.discard" of={review.token} variant="ghost" data-marketplace-action="cancel" run={cancel}>Cancel</HostButton><HostButton {...marketplacePress(review.package.id)} data-marketplace-action="confirm" run={() => { const staged = currentReview.current; return staged ? install(staged, true) : undefined; }}>Allow and install</HostButton></>}</Modal.Footer>
        </Modal>
    </section>;
}
