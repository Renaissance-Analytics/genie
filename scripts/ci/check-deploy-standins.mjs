#!/usr/bin/env node
// The stand-ins of the deployment adapters against what each provider publishes TODAY (Tynn #878). It reads one public page and changes
// nothing. A stand-in that does not fit is a failure; so is a field the description does not know. Usage: node check-deploy-standins.mjs
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const DESCRIPTION = 'https://cloud.laravel.com/api-docs/api.json';
const file = process.argv[2];
const api = file ? JSON.parse(readFileSync(file, 'utf8')) : await (await fetch(DESCRIPTION)).json();
const { answers, sends } = await import(pathToFileURL(resolve(import.meta.dirname, '../../test/fixtures/deploy-laravel-cloud.ts')).href);

const follow = (x) => { let at = x; while (at?.$ref) at = at.$ref.split('/').slice(1).reduce((o, k) => o[k], api); return at; };
const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);

/** Patterns are written for PHP: {Latin} is {Script=Latin} in JavaScript, and an escaped "&" has no need of it. One that cannot be read fits nothing. */
const fits = (pattern, value) => { try { return new RegExp(pattern.replaceAll('{Latin}', '{Script=Latin}').replaceAll('\\&', '&'), 'u').test(value); } catch { return false; } };

/** Every way `value` does not fit `raw`, as "where: what". */
function misfits(raw, value, where) {
    const s = follow(raw);
    if (!s || typeof s !== 'object') return [];
    const any = s.anyOf ?? s.oneOf;
    if (any) {
        const tries = any.map((x) => misfits(x, value, where));
        return tries.some((t) => t.length === 0) ? [] : tries.sort((a, b) => a.length - b.length)[0];
    }
    if (s.allOf) return s.allOf.flatMap((x) => misfits(x, value, where));
    const types = s.type === undefined ? null : [s.type].flat();
    const is = kind(value);
    if (types && !types.includes(is) && !(is === 'integer' && types.includes('number'))) return [`${where}: is ${is}, wanted ${types.join(' or ')}`];
    if (value === null) return [];
    // The published `version` of a database has the enum [""], which no value of its own list fits: read as "no enum".
    if (s.enum && !(s.enum.length === 1 && s.enum[0] === '') && !s.enum.includes(value)) return [`${where}: ${JSON.stringify(value)} is not one of its values`];
    if (s.const !== undefined && s.const !== value) return [`${where}: wanted ${JSON.stringify(s.const)}`];
    if (is === 'string' && s.pattern && !fits(s.pattern, value)) return [`${where}: does not fit the pattern`];
    if (is === 'array') return value.flatMap((v, i) => misfits(s.items, v, `${where}[${i}]`));
    if (is !== 'object' || !s.properties) return [];
    return [
        ...(s.required ?? []).filter((k) => !(k in value)).map((k) => `${where}.${k}: is missing`),
        ...Object.entries(value).flatMap(([k, v]) => (k in s.properties ? misfits(s.properties[k], v, `${where}.${k}`) : [`${where}.${k}: is not in the description`])),
    ];
}

const operation = (call) => { const [method, path] = call.split(' '); return follow(api.paths[path]?.[method.toLowerCase()]); };
const schemaOf = (x) => Object.values(follow(x)?.content ?? {})[0]?.schema;
let bad = 0;
const check = (what, schema, value) => {
    const found = schema ? misfits(schema, value, '') : ['the call or its schema is not in the description'];
    if (found.length) bad += 1;
    console.log(`CHECK ${what}: ${found.length ? `FAIL ${found.slice(0, 6).join('; ')}` : 'ok'}`);
};
for (const a of answers) check(`${a.call} ${a.status}`, schemaOf(operation(a.call)?.responses?.[a.status]), a.body);
for (const [name, s] of Object.entries(sends)) check(`sends ${name}`, schemaOf(operation(s.call)?.requestBody), s.body);
// The control: the same check must refuse a broken one, or its "ok" says nothing.
const broken = structuredClone(answers[0].body); delete broken.data.attributes.name;
const caught = misfits(schemaOf(operation(answers[0].call).responses[200]), broken, '').length > 0;
console.log(`CHECK control (a broken stand-in is refused): ${caught ? 'ok' : 'FAIL'}`);
const failed = bad > 0 || !caught;
console.log(`RESULT deploy stand-ins ${failed ? 'FAIL' : 'ok'}: ${answers.length} answers, ${Object.keys(sends).length} requests, ${bad} do not fit`);
process.exit(failed ? 1 : 0);
