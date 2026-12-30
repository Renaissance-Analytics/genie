/**
 * Tynn #1610: what "Test" says of an address whose packets are dropped, of a shut port and of a server that takes the connection and is silent.
 *   npx tsx scripts/model-server-live.ts <address whose packets are dropped>
 * For a test machine. The job makes the address: a firewall rule, or a number that nobody has.
 */
import { createServer, type AddressInfo } from 'node:net';
import { tryServer } from '../src/main/model-server-test.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') throw new Error('only on a test machine');
let bad = 0;
const says = async (what: string, address: string, want: RegExp): Promise<void> => {
    const t = Date.now(), r = await tryServer(address), said = r.ok ? 'reached' : `${r.what} ${r.cure}`;
    if (!want.test(said)) bad += 1;
    console.log(`${want.test(said) ? 'RIGHT' : 'WRONG'} ${what}, ${((Date.now() - t) / 1000).toFixed(1)} s | ${said}`);
};
// Read, so that it notices when the other end hangs up: without it the port is never shut.
const quiet = createServer((s) => { s.on('error', () => undefined); s.resume(); });
await new Promise<void>((done) => { quiet.listen(0, '127.0.0.1', done); });
const at = `http://127.0.0.1:${(quiet.address() as AddressInfo).port}`;
await says('packets are dropped', process.argv[2]!, /^There is no connection to .*firewall/);
await says('connected, and silent', at, /takes the connection.*busy/);
await new Promise((done) => { quiet.close(done); });
await says('the port is shut', at, /is there, but nothing answers/);
console.log(`RESULT reasons: ${bad === 0 ? 'all right' : `${bad} wrong`}`);
process.exit(bad === 0 ? 0 : 1);
