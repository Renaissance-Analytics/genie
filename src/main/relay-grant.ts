import { createHash, createPublicKey, verify } from 'node:crypto';
import type { PreAuth } from '../core/remote-protocol.js';
import { TYNN_ROLE_PRIMARY, primaryOrRestricted, type TynnRole } from '../core/tynn-role.js';

/**
 * A TYNN CONNECT GRANT, CHECKED BY THE HOST (Tynn #838) — Genie 1's `host-core/relay-host/grant.ts`, unchanged.
 *
 * Tynn mints a short-lived EdDSA JWS (`typ: wsgrant+jwt`) for a member it entitles to this workstation: who (`sub`,
 * `name`), how (`cap`: control | readonly), where (`scope`: `host:all` or `workspace:<id>`), why (`src`: owner, grant,
 * invite), until when (`exp`), bound to the member's key (`cnf.jkt`). The host verifies it against Tynn's published
 * keys, offline; whether it is STILL active (revoked, workstation locked) is Tynn's introspection, asked separately.
 */

export interface TynnJwk {
    kty: string;
    crv: string;
    kid: string;
    x: string;
    alg?: string;
    use?: string;
}

export type WorkspaceScope = 'host:all' | `workspace:${string}`;

/** Agent mail between two workstations' hosts, and nothing else (Tynn #426): the one scope of a `cap: mail` grant. */
const MAIL_SCOPE = 'mail';

export interface HostGrant {
    jti: string;
    sub: string;
    name: string | null;
    source: string | null;
    /** `mail` (Tynn #426): a grant of its own kind, which carries agent mail only; its `scopes` are empty, as it opens no workspace. */
    capability: 'control' | 'readonly' | 'mail';
    scopes: WorkspaceScope[];
    /** On a mail grant only: whose behalf it was made on, its owner's own workstations or a relationship between two people. */
    behalf?: 'owner' | 'relationship';
    /** Only on one made on behalf of a relationship: which. */
    relationship?: string;
    expiresAt: number;
    confirmationKeyThumbprint?: string;
    /** What Tynn says THIS workstation is (`aud_role`, genie#1278); anything but exactly the primary role reads as restricted. */
    audRole: TynnRole;
    /** The caller's own registered machine (`src_ws`), resolved by Tynn from its device binding; null when none. */
    sourceWorkstationId: string | null;
    /** Where a `src: share` grant's share came from (`share_origin`): a redeemed share LINK, an email invite, or an
     *  owner-made member share. Null when the grant does not say (an older Tynn, or a share of unknown origin). */
    shareOrigin: 'link' | 'invite' | 'member' | null;
}

/** `refusedByTynn`: Tynn said no, and `reason` is for the person as it is. `unanswered`: Tynn gave no answer (it was busy, faulty or not reached), which is not a no (Tynn #1587). */
export type GrantCheck = { ok: true; grant: HostGrant } | { ok: false; reason: string; unanswered?: true; refusedByTynn?: true };

const MEMBER_GRANT_TYPE = 'wsgrant+jwt';

function segment(seg: string): Record<string, unknown> | null {
    try {
        const v = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8')) as unknown;
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

const isScope = (v: unknown): v is WorkspaceScope => v === 'host:all' || (typeof v === 'string' && v.startsWith('workspace:') && v.length > 'workspace:'.length);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function verifyMemberGrant(token: string, opts: { keys: readonly TynnJwk[]; workstationId: string; now?: number; leewaySec?: number }): GrantCheck {
    const parts = token.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'not a compact JWS' };
    const [h, p, s] = parts as [string, string, string];
    const header = segment(h);
    const claims = segment(p);
    if (!header || !claims) return { ok: false, reason: 'invalid JWS encoding' };
    if (header.alg !== 'EdDSA') return { ok: false, reason: 'unsupported algorithm' };
    if (header.typ !== undefined && header.typ !== MEMBER_GRANT_TYPE) return { ok: false, reason: 'not a member grant' };

    const jwk = opts.keys.find((k) => k.kid === header.kid);
    if (!jwk) return { ok: false, reason: 'unknown signing key' };
    let signed = false;
    try {
        const key = createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: 'jwk' });
        signed = verify(null, Buffer.from(`${h}.${p}`, 'ascii'), key, Buffer.from(s, 'base64url'));
    } catch {
        signed = false;
    }
    if (!signed) return { ok: false, reason: 'signature verification failed' };

    const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
    const leeway = opts.leewaySec ?? 60;
    if (typeof claims.exp !== 'number' || nowSec > claims.exp + leeway) return { ok: false, reason: 'grant expired' };
    if (typeof claims.nbf === 'number' && nowSec + leeway < claims.nbf) return { ok: false, reason: 'grant not yet valid' };
    if (claims.aud !== opts.workstationId) return { ok: false, reason: 'grant audience mismatch' };

    const jti = text(claims.jti);
    const sub = text(claims.sub);
    const mail = claims.cap === 'mail' ? mailClaims(claims) : null;
    const capability = mail ? 'mail' as const : claims.cap === 'control' || claims.cap === 'readonly' ? claims.cap : null;
    const scopes = mail ? [] : Array.isArray(claims.scope) && claims.scope.length > 0 && claims.scope.every(isScope) ? (claims.scope as WorkspaceScope[]) : null;
    if (!jti || !sub || !capability || !scopes) return { ok: false, reason: 'invalid grant claims' };

    const cnf = claims.cnf !== null && typeof claims.cnf === 'object' ? text((claims.cnf as Record<string, unknown>).jkt) : null;
    return {
        ok: true,
        grant: {
            jti, sub, name: text(claims.name), source: text(claims.src), capability, scopes, expiresAt: claims.exp * 1000,
            audRole: primaryOrRestricted(claims.aud_role),
            sourceWorkstationId: text(claims.src_ws),
            shareOrigin: claims.share_origin === 'link' || claims.share_origin === 'invite' || claims.share_origin === 'member' ? claims.share_origin : null,
            ...(cnf ? { confirmationKeyThumbprint: cnf } : {}),
            ...(mail ?? {}),
        },
    };
}

/** What only a mail grant says, when it is in the one form Tynn makes: held to a key, from another workstation, no site, no other scope. */
function mailClaims(claims: Record<string, unknown>): { behalf: 'owner' } | { behalf: 'relationship'; relationship: string } | null {
    const { scope, sites, behalf } = claims;
    const cnf = claims.cnf !== null && typeof claims.cnf === 'object' ? text((claims.cnf as Record<string, unknown>).jkt) : null;
    const from = text(claims.src_ws);
    if (!Array.isArray(scope) || scope.length !== 1 || scope[0] !== MAIL_SCOPE) return null;
    if (sites === null || typeof sites !== 'object' || Object.keys(sites).length > 0) return null;
    if (!cnf || !from || from === claims.aud) return null;
    const relationship = text(claims.rel);
    if (behalf === 'owner') return claims.rel === undefined ? { behalf } : null;
    return behalf === 'relationship' && relationship ? { behalf, relationship } : null;
}

/** A guest's account as this host names them (Tynn #1268): the same person each time, and Tynn's id is not kept or shown. */
export function guestOf(sub: string): string {
    return `guest-${createHash('sha256').update(sub).digest('hex').slice(0, 32)}`;
}

/** Whether this workstation has that relationship, with that other workstation. */
export type KnowsContact = (relationship: string, workstationId: string) => boolean;

/**
 * Who the grant's holder is on THIS Genie. The owner's own grant is the owner; anyone else is a guest — of the whole
 * host (`host:all`), or of the one workspace named. Genie 2 scopes a guest to a single workspace, so a grant naming
 * several is refused in words rather than widened.
 */
export function principalOf(grant: HostGrant, signedInHere: string | null, knows: KnowsContact = () => false): { ok: true; principal: PreAuth } | { ok: false; reason: string } {
    const label = grant.name ?? grant.sub;
    // A MAIL GRANT (Tynn #426) is judged first and by itself: its holder is neither the owner nor a guest, only the workstation
    // Tynn names, and `mail` is what this host holds the connection to (remote-host.ts). Everywhere else it can do least.
    if (grant.capability === 'mail') {
        // ANOTHER PERSON'S WORKSTATION (Tynn #1556): by a relationship this one knows, whoever is signed in here, or nobody.
        // Which agents may write is asked for each message (contact-mail.ts).
        if (grant.behalf === 'relationship') {
            if (!grant.relationship || !grant.sourceWorkstationId || !knows(grant.relationship, grant.sourceWorkstationId)) return { ok: false, reason: 'this workstation has no such contact, so it takes no agent mail from it' };
            return { ok: true, principal: { label, isOwner: false, workspaceId: null, readonly: true, station: grant.sourceWorkstationId, mail: true, relationship: grant.relationship } };
        }
        if (signedInHere === null || signedInHere === '' || grant.sub !== signedInHere || !grant.sourceWorkstationId) return { ok: false, reason: "this workstation takes agent mail only from its owner's own workstations" };
        return { ok: true, principal: { label, isOwner: false, workspaceId: null, readonly: true, station: grant.sourceWorkstationId, mail: true } };
    }
    const readonly = grant.capability === 'readonly';
    // THE OWNER IS THE ACCOUNT SIGNED IN HERE (Tynn #757, security): Tynn's `src = owner` alone is not enough. A share-link
    // visit could leave Tynn holding a record whose owner is the VISITOR, and Tynn then signs `owner` into the visitor's
    // grant. So a grant is the owner's only when it is ALSO for the Tynn account signed in on this machine; any other
    // "owner" is a guest of the whole host, who meets the #731 Allow and has a guest's powers. Nobody signed in here:
    // nobody is the owner.
    const owner = grant.source === 'owner' && signedInHere !== null && signedInHere !== '' && grant.sub === signedInHere;
    // A WORKSTATION IN TYNN'S RESTRICTED ROLE (genie#1278 W5; the owner: such a host "auto-accept[s] connections from
    // known and paired devices"; 2026-10-28: "allow share links", then "links only") admits its owner connecting from
    // one of the owner's own registered machines, and a guest whose access came from a redeemed share LINK (`src = share`
    // with `share_origin = link`), scoped by that grant below exactly as in the primary role and never the owner. A member
    // share, an email-invite share, a share grant that does not say its origin (an older Tynn, or a share written before
    // origins were kept), every other guest, and an owner from an unbound device are refused. All of it from the
    // Tynn-signed grant. Unchanged by Tynn #893, which renamed it (test/admission-unchanged-893.test.ts).
    const ownersOwnMachine = owner && grant.sourceWorkstationId !== null;
    const shareLink = grant.source === 'share' && grant.shareOrigin === 'link';
    if (grant.audRole !== TYNN_ROLE_PRIMARY && !ownersOwnMachine && !shareLink) {
        if (grant.source === 'share') {
            return { ok: false, reason: `this workstation admits a guest only through a share link, and this access came from ${grant.shareOrigin === 'member' ? 'a member share' : grant.shareOrigin === 'invite' ? 'an email invite' : 'a share Tynn did not identify as a link'}` };
        }
        return { ok: false, reason: 'this workstation accepts only its owner, from the owner’s own paired machines, and share links' };
    }
    // The owner's own machine says which one it is (P9): Tynn's `src_ws`, what a host takes agent mail from.
    if (owner) return { ok: true, principal: { label, isOwner: true, workspaceId: null, readonly, ...(grant.sourceWorkstationId ? { station: grant.sourceWorkstationId } : {}) } };
    // Tynn's "owner" for someone else reaches the whole host, as Tynn scoped it, but as a guest.
    if (grant.source === 'owner' || grant.scopes.includes('host:all')) return { ok: true, principal: { label, isOwner: false, workspaceId: null, readonly } };
    const workspaces = grant.scopes.map((s) => s.slice('workspace:'.length));
    if (workspaces.length !== 1) return { ok: false, reason: `this Genie shares one workspace per link; this grant names ${workspaces.length}` };
    return { ok: true, principal: { label, isOwner: false, workspaceId: workspaces[0]!, readonly } };
}
