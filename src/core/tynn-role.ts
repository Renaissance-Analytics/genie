/**
 * THE ROLE TYNN GIVES A WORKSTATION, AS THIS GENIE READS IT (genie#1278 W5; the owner, 2026-10-27: "no agent running on a
 * workstation should ever be able to change this setting by hacking the db or flipping a bool in a config file").
 *
 * Genie speaks only of hosts, clients and the launcher (Tynn #893; the owner, 2026-11-18). Tynn's API still gives each
 * workstation one of two roles, and who a host admits still depends on it (relay-grant.ts `principalOf`, unchanged:
 * coordinator ruling 2026-12-16). Genie keeps that branch under neutral names; the two words Tynn sends are the data
 * constants below and nowhere else (test/no-pilot-drone-893.test.ts). Remove them when Tynn removes the role.
 *
 * The role lives in Tynn. Genie's ONLY input is Tynn's answer to `GET /api/v1/workstations/me` and the role Tynn signs
 * into a connect grant; nothing here reads a setting, a file or a database value. Signed in to Tynn, anything but the
 * primary role is the restricted one (an unreadable answer, an unbound pairing, Tynn unreachable): fail closed. Signed
 * out, this Genie is not on the Tynn network and there is no Tynn role to apply.
 *
 * CONNECTING OUT IS NEVER JUDGED BY THE ROLE (Tynn #423). Tynn decides who may connect (its entitlement: the owner, a
 * share, a link), and the host decides whom it admits (relay-grant.ts principalOf). Genie no longer changes a role.
 */

/** Tynn's API value for a workstation that admits its owner from anywhere and every share (Tynn API data). */
export const TYNN_ROLE_PRIMARY = 'pilot';
/** Tynn's API value for a workstation that admits only its owner's own machines and share links (Tynn API data). */
export const TYNN_ROLE_RESTRICTED = 'drone';

export type TynnRole = typeof TYNN_ROLE_PRIMARY | typeof TYNN_ROLE_RESTRICTED;

/** What Tynn said this pairing is, if anything. */
export type RoleReading = { readonly signedIn: false } | { readonly signedIn: true; readonly role: TynnRole | null };

/** One of Tynn's two values exactly, else no answer. */
export function tynnRoleOf(value: unknown): TynnRole | null {
    return value === TYNN_ROLE_PRIMARY || value === TYNN_ROLE_RESTRICTED ? value : null;
}

/** The role in Tynn's `me` answer: exactly one of Tynn's two values, else no answer. */
export function parseMeRole(body: unknown): TynnRole | null {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
    return tynnRoleOf((body as { role?: unknown }).role);
}

/** Anything but exactly the primary role reads as restricted (fail closed). */
export function primaryOrRestricted(value: unknown): TynnRole {
    return value === TYNN_ROLE_PRIMARY ? TYNN_ROLE_PRIMARY : TYNN_ROLE_RESTRICTED;
}

/** Signed in: primary only when Tynn says so, otherwise restricted. Signed out: null (not on the Tynn network). */
export function effectiveRoleOf(reading: RoleReading): TynnRole | null {
    if (!reading.signedIn) return null;
    return primaryOrRestricted(reading.role);
}
