import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { CREDIT, noticeFile, NOTICES } from '../src/core/compliance/content/notices.js';
import { SOURCES } from '../src/core/compliance/content/sources.js';
import { LICENSOR } from '../src/core/licensor.js';

/**
 * WHERE THE COMPLIANCE CONTENT COMES FROM, AND ON WHAT TERMS (Tynn #509). The content folder has a NOTICE and its own
 * licence, Genie's LICENSE leaves it out, no certification mark is ever drawn, and the private working notes the content
 * was checked with stay out of this public repository.
 */

const CONTENT = 'src/core/compliance/content';
const text = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const oneLine = (s: string) => s.replace(/\s+/g, ' ');
/** The person approved this line. It is used as it is, and nothing is added to it. */
const APPROVED = `produced with OpenAI Codex for ${LICENSOR}, revised by Genie's maintainers`;
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';

describe('the content folder has its NOTICE', () => {
    it('is there, and says what the product shows: one text, not two', () => {
        expect(existsSync(`${CONTENT}/NOTICE`)).toBe(true);
        expect(text(`${CONTENT}/NOTICE`)).toBe(noticeFile());
        expect(NOTICES.length).toBeGreaterThan(0);
        for (const n of NOTICES) expect(oneLine(noticeFile())).toContain(oneLine(`${n.title} ${n.text}`));
    });

    it('credits with the approved line, alone on its line, once', () => {
        expect(CREDIT).toBe(APPROVED);
        expect(noticeFile().split('\n').filter((l) => l === APPROVED)).toEqual([APPROVED]);
        expect(noticeFile().split(/OpenAI|Codex for/).length).toBe(3);
    });

    it.each<[string, readonly RegExp[]]>([
        ['its licence', [/Creative Commons Attribution 4\.0/, new RegExp(CC_BY.replaceAll('.', '\\.')), /what you changed/i]],
        ['no legal advice', [/not legal advice/i]],
        ['no warranty', [/no warranty/i]],
        ['no affiliation or endorsement', [/not affiliated/i, /endorse/i]],
        ['marks belong to their owners, and the AICPA\'s by name', [/belong to their owners/i, /SOC 1, SOC 2 and SOC 3 are registered trademarks of the AICPA/, /shows no logo, badge or seal/i]],
        ['EU attribution', [/© European Union/, /https:\/\/eur-lex\.europa\.eu/, /our own words/i, /European Data Protection Board/]],
        ['OWASP attribution', [/OWASP Foundation/, /https:\/\/owasp\.org/, /https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\//]],
    ])('says: %s', (_what, says) => {
        const all = oneLine(NOTICES.map((n) => `${n.title} ${n.text}`).join(' '));
        for (const s of says) expect(all).toMatch(s);
    });

    it('names whom the content really cites', () => {
        const publishers = new Set(SOURCES.flatMap((s) => (s.origin === 'published' ? [s.publisher] : [])));
        for (const p of ['European Union', 'European Data Protection Board', 'OWASP', 'AICPA']) expect(publishers, p).toContain(p);
    });

    it('claims nothing about anybody', () => { expect(claimsIn(noticeFile())).toEqual([]); });
});

describe('Genie\'s LICENSE', () => {
    it('leaves the content out, under CC BY 4.0 and with the approved credit', () => {
        expect(existsSync('LICENSE')).toBe(true);
        const licence = text('LICENSE');
        const at = licence.indexOf('Exception: the compliance content');
        expect(at).toBeGreaterThan(0);
        // The exception is the only place that gives the content's licence.
        expect(licence.slice(0, at)).not.toMatch(/Creative Commons/);
        const exception = licence.slice(at);
        for (const s of [`${CONTENT}/`, 'Creative Commons Attribution 4.0', CC_BY, `\n    ${APPROVED}\n`, 'NOTICE']) expect(exception).toContain(s);
    });

    // The person's choice, 2026-12-23: friendly to open source, no rebranding; and, the same day, free use for everyone, also at work.
    it('is the PolyForm Noncommercial text, word for word', () => {
        const licence = text('LICENSE');
        const from = licence.indexOf('# PolyForm Noncommercial License 1.0.0');
        const to = licence.indexOf('Exception: the compliance content');
        expect(from).toBeGreaterThan(0);
        // The published text (polyformproject/polyform-licenses 1.0.0): changed, it is another licence and may not carry the name.
        expect(createHash('sha256').update(`${licence.slice(from, to).trim()}\n`).digest('hex')).toBe('c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5');
    });

    it('says beside it that selling Genie needs an agreement, and that nobody may rebrand Genie', () => {
        const licence = text('LICENSE');
        const ours = licence.slice(0, licence.indexOf('# PolyForm Noncommercial License 1.0.0'));
        expect(ours).not.toMatch(/All rights reserved/i);
        for (const s of ['apply together', `Selling Genie, or offering it as a paid product or service, needs a separate written agreement with ${LICENSOR}`, 'It is not an "open source" licence', 'Keep the credit', 'Do not rebrand it', 'Say what you changed', 'No rights to the marks']) expect(oneLine(ours), s).toContain(s);
        // These lines travel with every copy: the PolyForm text says so of lines that begin this way.
        expect(ours.split('\n').filter((l) => l.startsWith('Required Notice: ')).length).toBe(2);
    });
});

/** What is no part of the repository: installed, built, or a run's own output. */
const NOT_OURS = new Set(['node_modules', 'dist', 'out', 'release', '.git', 'ci-out', 'sandbox', 'v1-installers', '.patch', 'test-results', 'playwright-report', '.vite']);
function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const path = dir === '.' ? e.name : `${dir}/${e.name}`;
        if (NOT_OURS.has(e.name) || e.isSymbolicLink()) return [];
        return e.isDirectory() ? files(path) : e.isFile() ? [path] : [];
    });
}

const SCHEME = '(?:soc ?[123]|aicpa|iso(?: iec)? ?\\d{4,5}|pci(?: dss| ssc)?|hitrust|hipaa|gdpr|fedramp|cmmc|ccpa|nist|owasp|cis controls)';
const MARK = '(?:logo|badge|seal|emblem)s?';
const SHOWN = new RegExp(`\\b${SCHEME}\\b.{0,24}\\b${MARK}\\b|\\b${MARK}\\b.{0,24}\\b${SCHEME}\\b|\\b${SCHEME} (?:compliant|certified)\\b`);
const NAMED = new RegExp(`\\b${SCHEME}\\b`);
/** Words as they are said: "Soc2Badge", "soc-2_badge" and "SOC 2 badge" are one. An address is not a sentence. */
const said = (s: string) => s.replace(/https?:\/\/[^\s"'`)]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
const showsAMark = (line: string) => SHOWN.test(said(line));
const isAMark = (path: string) => /\.(?:svg|png|jpe?g|gif|webp|avif|ico|icns|bmp)$/i.test(path) && NAMED.test(said(path));

describe('no certification logo', () => {
    // The notice says there are none, so it is the one place that puts the words side by side.
    const SOURCE = /\.(?:tsx?|mts|cts|html|css|svg)$/;
    const ours = ['src', 'public', 'build', 'packages'].filter((d) => existsSync(d)).flatMap(files);

    it('is among the pictures the product ships', () => {
        const pictures = ours.filter((f) => /\.(?:svg|png|ico|icns)$/i.test(f));
        expect(pictures.length).toBeGreaterThan(0);
        expect(pictures.filter(isAMark)).toEqual([]);
    });

    it('is named, drawn or claimed anywhere in the product\'s text', () => {
        const read = [...ours, ...readdirSync('.').filter((f) => f.endsWith('.html'))].filter((f) => SOURCE.test(f) && f !== `${CONTENT}/notices.ts`);
        expect(read.length).toBeGreaterThan(500);
        expect(read.flatMap((f) => text(f).split('\n').flatMap((line, i) => (showsAMark(line) ? [`${f}:${i + 1}: ${line.trim().slice(0, 100)}`] : [])))).toEqual([]);
    }, 60_000);

    it('CONTROL: the guard finds one, however it is written, and passes the names alone', () => {
        for (const line of ['<Soc2Badge />', "import logo from './hitrust-logo.svg'", '<img alt="AICPA SOC 2 seal" />', 'Show the ISO 27001 logo', "'PCI DSS Compliant'", 'HIPAA certified', 'a badge for ISO/IEC 27001']) expect(showsAMark(line), line).toBe(true);
        for (const line of ['SOC 2', 'Is SOC 2 a certification?', 'the provider logo', 'an unread badge', "url: 'https://example.org/pci-dss-compliant-service'"]) expect(showsAMark(line), line).toBe(false);
        for (const path of ['public/soc2.svg', 'src/renderer/icons/iso-27001.png', 'build/PciDss.ico']) expect(isAMark(path), path).toBe(true);
        for (const path of ['public/icon.svg', 'src/renderer/logos/claude.svg', 'docs/soc2.md']) expect(isAMark(path), path).toBe(false);
    });
});

describe('the private working notes stay out', () => {
    const PLACE = /corpus-verify|security-compliance-corpus/i;
    // Names only that material has.
    const NAMES = new Set(['root-agent-prompt.md', 'validation-report.json', 'schema-and-ingestion.md', 'control-catalog.md', 'framework-crosswalk.md', 'notification-matrix.md', 'relationships.jsonl', 'nodes.jsonl']);
    const HEADING = /^# Corpus (?:fact-)?check\b/m;
    const isPrivate = (path: string) => PLACE.test(path) || NAMES.has(path.split('/').at(-1)!.toLowerCase());
    const quotes = (body: string) => PLACE.test(body) || HEADING.test(body);

    it('no file of theirs is here, and no file quotes or points at them', () => {
        const all = files('.');
        expect(all.length).toBeGreaterThan(1000);
        expect(all.filter(isPrivate)).toEqual([]);
        const readable = all.filter((f) => /\.(?:md|txt|jsonl?|ya?ml|[cm]?[jt]sx?|html)$/i.test(f) && f !== 'test/compliance-notice-509.test.ts' && statSync(join('.', f)).size < 2_000_000);
        expect(readable.filter((f) => quotes(text(f)))).toEqual([]);
    }, 60_000);

    it('CONTROL: the guard finds them by place, by name and by heading', () => {
        for (const path of ['docs/corpus-verify/law.md', 'SaaS-Security-Compliance-Corpus-v1.0/README.md', 'docs/Control-Catalog.md']) expect(isPrivate(path), path).toBe(true);
        for (const path of ['README.md', 'docs/controls.md', `${CONTENT}/controls.ts`]) expect(isPrivate(path), path).toBe(false);
        expect(quotes('Intro\n# Corpus fact-check: x\n')).toBe(true);
        expect(quotes('see .ai/corpus-verify/law.md')).toBe(true);
        expect(quotes('The records were checked.')).toBe(false);
    });
});
