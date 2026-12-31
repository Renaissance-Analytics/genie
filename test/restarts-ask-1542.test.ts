import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';

/*
 * WHOEVER ENDS AN AGENT TO START IT AGAIN ASKS BEFORE THE START WHETHER IT IS STILL WANTED (Tynn #1542). The person's Stop may have come
 * meanwhile, and only the try itself knows it for good: once the person has started the agent and stopped it again, the host does not refuse
 * a restart from before. So a way that is added later has to ask too, and this names one that does not.
 */
interface Node { readonly type: string; readonly start: number; readonly end: number; readonly [key: string]: unknown }
interface Call { readonly name: string; readonly at: number; readonly again: boolean; readonly given: readonly string[]; readonly own: string | null }

const START = /^start(Agent|Now)?$/;
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
const nameOf = (node: unknown): string => {
    if (!isNode(node)) return '';
    if (node.type === 'PrivateIdentifier') return `#${String(node.name)}`;
    if (node.type === 'Identifier') return String(node.name);
    return node.type === 'MemberExpression' ? nameOf(node.property) : '';
};
/** `again: true` among what a call is given. */
const saysAgain = (node: unknown): boolean => isNode(node) && node.type === 'ObjectExpression' && (node.properties as Node[]).some((p) => p.type === 'Property' && nameOf(p.key) === 'again');

/** The places in one file, each by the name of its method or function, and which of them do not ask. */
function restarts(file: string, text: string): { places: string[]; careless: string[] } {
    const members = new Map<string, Call[]>();
    /** `outside`: not in a function yet, so that one named here is a place of its own. */
    const walk = (node: Node, member: string, outside: boolean): void => {
        // A port only hands the question on: `againTry: (id) => host.againTry(id)`.
        if (node.type === 'Property' && nameOf(node.key) === 'againTry') return;
        let of = member, still = outside;
        if (outside && (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition')) { of = nameOf(node.key); still = false; }
        else if (outside && node.type === 'FunctionDeclaration') { of = nameOf(node.id) || 'default'; still = false; }
        else if (outside && node.type === 'VariableDeclarator') { of = nameOf(node.id); still = false; }
        if (node.type === 'CallExpression') {
            const name = nameOf(node.callee), given = node.arguments as Node[], callee = node.callee as Node;
            const own = callee.type === 'MemberExpression' && (callee.object as Node).type === 'ThisExpression' ? name : null;
            members.set(of, [...(members.get(of) ?? []), { name, at: callee.end, again: name === 'stop' && given.some(saysAgain), given: given.map(nameOf), own }]);
        }
        for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, of, still);
    };
    walk(parseAst(text, { lang: 'ts' }) as unknown as Node, 'the file', true);

    const inOrder = (calls: readonly Call[]): Call[] => [...calls].sort((a, b) => a.at - b.at);
    const isTry = (call: Call): boolean => call.again || call.name === 'againTry';
    /** Every start has the question before it, and there is one. `after`: only the starts after such a stop count, and each stop is a new question. */
    const asks = (calls: readonly Call[], after: boolean): boolean => {
        let on = !after, asked = false, some = false;
        for (const call of calls) {
            if (after && isTry(call)) { on = true; asked = false; }
            else if (call.name === 'wanted') asked = true;
            else if (on && START.test(call.name)) { if (!asked) return false; some = true; }
        }
        return some;
    };
    const places: string[] = [], careless: string[] = [];
    for (const [name, found] of members) {
        const calls = inOrder(found), first = calls.findIndex(isTry);
        if (first < 0) continue;
        places.push(`${file} ${name}`);
        const later = calls.slice(first);
        // The start may stand before the stop (one object with both), or in a method of the same class that the try is given to.
        const ok = later.some((call) => START.test(call.name)) ? asks(calls, true)
            : asks(calls, false) || later.some((call) => call.own !== null && call.given.includes('again') && asks(inOrder(members.get(call.own) ?? []), false));
        if (!ok) careless.push(`${file} ${name}`);
    }
    return { places, careless };
}

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

describe('whoever ends an agent to start it again', () => {
    const main = join(process.cwd(), 'src', 'main');
    const all = files(main).map((path) => ({ name: relative(main, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }))
        .filter(({ text }) => /againTry|again:/.test(text)).map(({ name, text }) => restarts(name, text));

    it('is found, each of them', () => {
        const places = all.flatMap((f) => f.places);
        for (const place of ['agent-ops-host.ts restartAgent', 'trust-restart.ts stopToStartAgain', 'trust-restart.ts trustRestart', 'session-host.ts cutForSetting', 'session-host.ts #moveBack']) expect(places).toContain(place);
        expect(places.some((place) => place.startsWith('host-tynn-recovery.ts '))).toBe(true);
    });

    it('asks before the start whether it is still wanted', () => {
        expect(all.flatMap((f) => f.careless)).toEqual([]);
    });

    it.each([
        ['one that does not ask', 'function r() { host.stop(id, { again: true }); const again = host.againTry(id); host.start(record); again.over(); }', true],
        ['one that takes no try at all', 'const r = async () => { await ports.host.stop(id, { again: true }); await start(record); };', true],
        ['one that asks after the start', 'function r() { host.stop(id, { again: true }); host.start(record); again.wanted(); }', true],
        ['the second of two in one method', 'class H { r() { this.stop(id, { again: true }); if (!again.wanted()) return; this.start(a); this.stop(id, { again: true }); this.start(b); } }', true],
        ['a try given to a method that does not ask', 'class H { r() { this.stop(id, { again: true }); const again = this.againTry(id); void this.#go(id, again); } #go(id, again) { this.start(id); } }', true],
        ['one whose start is not found', 'function r() { host.stop(id, { again: true }); }', true],
        ['CONTROL: one that asks', 'function r() { host.stop(id, { again: true }); if (!again.wanted()) return; host.start(record); }', false],
        ['CONTROL: a try given to a method that asks', 'class H { r() { this.stop(id, { again: true }); const again = this.againTry(id); void this.#go(id, again); } #go(id, again) { if (!again.wanted()) return; this.start(id); } }', false],
        ['CONTROL: a plain Stop, and a port', 'const r = { stop: () => host.stop(id), start: () => host.start(id), againTry: (id) => host.againTry(id) };', false],
    ] as const)('%s', (_name, text, careless) => {
        expect(restarts('x.ts', text).careless).toEqual(careless ? ['x.ts r'] : []);
    });
});
