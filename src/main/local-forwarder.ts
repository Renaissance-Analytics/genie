import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerKind } from '../core/local-request.js';
/** Tynn #1610: not built yet. A plain pass-through without any of its limits. */
export interface Forwarder { readonly address: string; readonly key: string; close(): Promise<void> }
export async function startForwarder({ to }: { readonly to: string; readonly server: ServerKind }): Promise<Forwarder> {
    const s = createServer((req, res) => { const up = request(new URL(req.url ?? '/', to), { method: req.method, headers: req.headers }, (a) => { res.writeHead(a.statusCode ?? 502, a.headers); a.pipe(res); a.on('error', () => { res.end(); }); }); up.on('error', (e) => { res.writeHead(502); res.end(String(e)); }); req.pipe(up); });
    await new Promise<void>((done) => { s.listen(0, '0.0.0.0', done); });
    return { address: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`, key: 'none', close: () => new Promise((done) => { s.close(() => { done(); }); s.closeAllConnections(); }) };
}
