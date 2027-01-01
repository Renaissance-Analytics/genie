import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyMemberGrant, type TynnJwk } from '../src/main/relay-grant.js';

/**
 * WHAT THE TYNN-SIGNED GRANT SAYS OF WHO IS CALLING (genie#1278 W5): `src_ws`, the caller's own registered computer, resolved by
 * Tynn from its device binding, and `share_origin`, how a share came to them. Who comes in by that: who-gets-in-1117.test.ts.
 */

const key = generateKeyPairSync('ed25519');
const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 't1' } as TynnJwk;
const WS = 'ws_target';

function grant(claims: Record<string, unknown>) {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 't1' });
    const body = b64({ aud: WS, exp: Math.floor(Date.now() / 1000) + 300, jti: 'g', sub: 'u1', cap: 'control', scope: ['host:all'], ...claims });
    const token = `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), key.privateKey).toString('base64url')}`;
    const checked = verifyMemberGrant(token, { keys: [jwk], workstationId: WS });
    if (!checked.ok) throw new Error(checked.reason);
    return checked.grant;
}

describe('the grant says who is calling', () => {
    it('reads src_ws from the signed claims', () => {
        expect(grant({ src: 'owner', src_ws: 'ws_laptop' }).sourceWorkstationId).toBe('ws_laptop');
        expect(grant({ src: 'owner' }).sourceWorkstationId).toBeNull();
    });

    it('reads share_origin from the signed claims; anything but a known origin is none', () => {
        for (const v of ['link', 'member', 'invite']) expect(grant({ src: 'share', share_origin: v }).shareOrigin).toBe(v);
        for (const v of [undefined, 'LINK', 'link ', true, 'owner']) expect(grant({ src: 'share', share_origin: v }).shareOrigin).toBeNull();
    });
});
