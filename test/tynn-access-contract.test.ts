import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TYNN_API_VERSION } from '../src/core/tynn-api-version.js';
import { machineAccessOf } from '../src/core/who-has-access.js';
import { readOwnWorkstation } from '../src/main/own-workstation-reader.js';
import { connectableWorkstations } from '../src/main/tynn-network.js';

/** What Genie reads of a workstation on the date it speaks, held to the file tynn.ai holds its live answers to (Tynn #1117). */
const DATE = '2026-12-31';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const bytes = read(`../contracts/tynn-rest/${DATE}/shapes.json`);
const contract = JSON.parse(bytes) as { contract: string; bodies: Record<string, { request: string; status: number; shape: Record<string, string>; example: unknown }> };
const pin = JSON.parse(read(`../contracts/tynn-rest-${DATE}.pin.json`)) as Record<string, string>;

/** The example, noting every key that is read from it. */
function noting(value: unknown, seen: Set<string>, at = ''): unknown {
    if (typeof value !== 'object' || value === null) return value;
    return new Proxy(value, {
        get(target, key, self) {
            const inner = Reflect.get(target, key, self) as unknown;
            if (typeof key !== 'string') return inner;
            if (Array.isArray(target)) return /^\d+$/.test(key) ? noting(inner, seen, `${at}[]`) : inner;
            // Asked by a promise and by JSON, not by a reader.
            if (key === 'then' || key === 'toJSON') return inner;
            const path = at === '' ? key : `${at}.${key}`;
            seen.add(path);
            return noting(inner, seen, path);
        },
    });
}
const body = (name: string) => contract.bodies[name]!;
const unknownTo = (name: string, seen: Set<string>) => [...seen].filter((p) => !Object.keys(body(name).shape).some((s) => s === p || s.startsWith(`${p}.`) || s.startsWith(`${p}[]`))).sort();
const answering = (name: string, seen: Set<string>) => {
    const asked: string[] = [];
    return { asked, request: async (path: string, init: { method: string }) => { asked.push(`${init.method} ${path}`); return { ok: true, status: body(name).status, json: async () => noting(body(name).example, seen) }; } };
};

describe("Tynn's answers about a workstation, pinned", () => {
    it('is the bytes tynn.ai published for the date Genie speaks', () => {
        expect(TYNN_API_VERSION).toBe(DATE);
        expect(contract.contract).toBe(DATE);
        expect(pin).toMatchObject({ repository: 'Renaissance-Analytics/tynn.ai', contract: 'rest', version: DATE, path: `contracts/rest/${DATE}/shapes.json` });
        expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(pin.sha256);
    });

    it('who has access is read from keys Tynn gives', () => {
        const seen = new Set<string>();
        const machine = machineAccessOf(noting(body('this_workstation').example, seen))!;
        expect(machine.people.map((p) => [p.name ?? p.email, p.notLetIn, p.several, p.whole])).toEqual([
            ['Kim Harbour', true, true, false], ['Robin Vale', false, false, true], ['ada@example.com', true, false, true],
        ]);
        expect(machine.links).toHaveLength(1);
        expect(seen).toContain('shares[].held');
        expect(seen).toContain('accepted_invites[].held');
        // An accepted invite says no `several_workspaces`; Genie counts its workspaces then.
        expect(unknownTo('this_workstation', seen)).toEqual(['accepted_invites[].several_workspaces']);
    });

    it('the own workstation is read from keys Tynn gives', async () => {
        const seen = new Set<string>(), tynn = answering('workstation.me', seen);
        expect(await readOwnWorkstation(tynn.request)).toEqual({ answered: true, words: 'this workstation', cloud: false });
        expect(tynn.asked).toEqual([body('workstation.me').request]);
        expect(unknownTo('workstation.me', seen)).toEqual([]);
    });

    it('the workstations one can connect to are read from keys Tynn gives', async () => {
        const seen = new Set<string>(), tynn = answering('workstations.connectable', seen);
        const said = await connectableWorkstations(tynn.request, new Set());
        expect(said).toMatchObject({ ok: true, workstations: [{ name: 'Studio', active: true, connectable: true, local: true, mine: true, online: null }] });
        expect(tynn.asked).toEqual([body('workstations.connectable').request]);
        expect(unknownTo('workstations.connectable', seen)).toEqual([]);
    });
});
