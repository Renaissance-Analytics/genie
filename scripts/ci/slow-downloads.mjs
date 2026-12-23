/**
 * SLOW DOWNLOADS, WITH NOTHING ELSE TOUCHED (Tynn #1153): an HTTPS CONNECT proxy on 127.0.0.1 that passes the bytes through
 * at a chosen rate, so a vendor's real installer takes as long as it does on a slow line. TLS is end to end: it reads and
 * changes nothing, only how fast the bytes arrive. The rate is shared by every connection, as a line is.
 *
 *   const slow = await startSlowDownloads();
 *   slow.setRate(2_500_000);   // bytes a second; 0 = as fast as they come (the start)
 *   HTTPS_PROXY=slow.url       // what a program is told
 *
 * `log()` lists each connection's host, bytes and seconds: the positive control that a download did go through it.
 */
import { createServer } from 'node:http';
import { connect } from 'node:net';

/** When a chunk of `bytes` may be followed by the next, on a line of `rate` bytes a second that is busy until `busyUntil`. */
export function lineFreeAt(now, busyUntil, bytes, rate) {
    if (!(rate > 0)) return now;
    return Math.max(now, busyUntil) + (bytes / rate) * 1000;
}

export async function startSlowDownloads() {
    let rate = 0;
    let busyUntil = 0;
    const connections = [];
    const sockets = new Set();
    const server = createServer((_req, res) => { res.writeHead(405, { Connection: 'close' }); res.end('CONNECT only'); });
    server.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        const at = /^([^:]+):(\d+)$/.exec(req.url ?? '');
        if (!at) { client.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
        const entry = { host: at[1], bytes: 0, startedAt: Date.now(), endedAt: null, slowed: rate > 0 };
        connections.push(entry);
        const upstream = connect(Number(at[2]), at[1], () => {
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length > 0) upstream.write(head);
            client.pipe(upstream);
        });
        for (const s of [client, upstream]) sockets.add(s);
        upstream.on('data', (chunk) => {
            entry.bytes += chunk.length;
            const now = Date.now();
            busyUntil = lineFreeAt(now, busyUntil, chunk.length, rate);
            const room = client.write(chunk);
            const wait = busyUntil - now;
            if (wait <= 5 && room) return;
            upstream.pause();
            const go = () => { if (wait > 5) setTimeout(() => upstream.resume(), wait); else upstream.resume(); };
            if (room) go(); else client.once('drain', go);
        });
        const over = () => { entry.endedAt ??= Date.now(); sockets.delete(client); sockets.delete(upstream); client.destroy(); upstream.destroy(); };
        upstream.on('end', () => { client.end(); entry.endedAt ??= Date.now(); });
        for (const s of [client, upstream]) { s.on('error', over); s.on('close', over); }
    });
    await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
    const { port } = server.address();
    return {
        port,
        url: `http://127.0.0.1:${port}`,
        setRate(bytesPerSecond) { rate = bytesPerSecond; busyUntil = 0; },
        log: () => connections.map((c) => ({ host: c.host, bytes: c.bytes, slowed: c.slowed, seconds: Math.round(((c.endedAt ?? Date.now()) - c.startedAt) / 100) / 10, open: c.endedAt === null })),
        close: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.closeAllConnections?.(); server.close(() => done()); }),
    };
}
