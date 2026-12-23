import { describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { needsAGo, orderIn } from '../src/core/compliance/plans.js';
import { CONTROL_DOMAINS, type Control, type ControlId, type RequirementId } from '../src/core/compliance/types.js';

/**
 * THE CONTROLS GENIE SHIPS (Tynn #506). An agent reads them while it works on a real repo, so a way to check one is a
 * person's plan and never an order: the first block holds the wording to that, and has the raw material's own sentences
 * to show that it can fail. The rest pins what was corrected, so an edit cannot bring the old text back.
 */

const control = (id: ControlId): Control => {
    const found = SHIPPED.controls.find((c) => c.id === id);
    expect(found, id).toBeDefined();
    return found!;
};
const plan = (id: ControlId) => Object.values(control(id).verification).join(' ');
const domainOf = (id: ControlId) => id.split('-')[1]!;
const DOMAINS = Object.keys(CONTROL_DOMAINS);

describe('a way to check a control is a person\'s plan, never an order to an agent', () => {
    it.each([
        ['deploys', 'Attempt unauthorized production deployment and verify denial; trace a released artifact to reviewed source and approved pipeline.'],
        ['destroys backups', 'Confirm an attacker with production-admin access cannot destroy every recovery copy; verify missing backups alert.'],
        ['deletes logs', 'Stop a test input and verify alert; attempt unauthorized deletion and tenant-crossing log export.'],
        ['revokes', 'Export a representative dataset and verify it can be used independently; revoke integration credentials.'],
        ['overloads', 'Drive one synthetic tenant to its limit and verify another retains agreed service behavior.'],
        ['injects', 'Place malicious instructions in retrieved content; verify they cannot grant privilege, exfiltrate secrets, or execute an unapproved action.'],
        ['breaks in', 'Try wrong-tenant federation, reused invitations, session use after revocation, and bypass through alternate login paths.'],
        ['locks out', 'Disable a test worker and verify cloud, code, VPN, SaaS, database, and tokens lose access; follow review removals to completion.'],
        ['deletes, after a phrase', 'With two synthetic tenants, delete a record of the other one.'],
        ['deploys, after another sentence', 'A person reads the rules. Then deploy the canary.'],
    ])('the raw material\'s sentence that %s is refused', (_what, text) => {
        expect(orderIn(text)).not.toBeNull();
    });

    it('one that says who does it is still asked for a go', () => {
        const raw = 'User from tenant A attempts read, edit, delete, export, and admin actions for tenant B via direct API identifiers.';
        expect(needsAGo(raw)).toBe(true);
        expect(needsAGo('A person restores the data in isolation.')).toBe(true);
    });

    it('CONTROL: a plan is not refused, and reading alone needs no go', () => {
        expect(orderIn('A person signs in as a synthetic user of tenant A and tries to delete a record of tenant B. Each try is refused.')).toBeNull();
        const reads = 'A person lists the repositories from the live account and compares them with the register.';
        expect(orderIn(reads)).toBeNull();
        expect(needsAGo(reads)).toBe(false);
    });

    it('holds for every control that ships', () => {
        expect(SHIPPED.controls.length).toBeGreaterThan(0);
        expect(SHIPPED.controls.filter((c) => orderIn(c.verification.method) !== null).map((c) => `${c.id}: ${orderIn(c.verification.method)}`)).toEqual([]);
        expect(SHIPPED.controls.filter((c) => needsAGo(c.verification.method) && !c.verification.needs_your_go).map((c) => c.id)).toEqual([]);
    });

    it('a plan that needs a go names a target that is made for it', () => {
        const asks = SHIPPED.controls.filter((c) => c.verification.needs_your_go);
        expect(asks.length).toBeGreaterThan(30);
        expect(asks.filter((c) => !/\b(synthetic|test|canary|drill|made-up|exercise)\b/i.test(c.verification.synthetic_target)).map((c) => c.id)).toEqual([]);
    });

    it('a plan that needs none is one of these, which only read or talk: a new one is added here', () => {
        expect(SHIPPED.controls.filter((c) => !c.verification.needs_your_go).map((c) => c.id)).toEqual([
            'CTRL-GOV-01', 'CTRL-GOV-02', 'CTRL-GOV-03', 'CTRL-GOV-04', 'CTRL-APP-04', 'CTRL-CLOUD-03', 'CTRL-ENDPOINT-02', 'CTRL-PEOPLE-01', 'CTRL-PEOPLE-04', 'CTRL-VENDOR-01', 'CTRL-VENDOR-02', 'CTRL-IR-04', 'CTRL-BCDR-01', 'CTRL-PRIV-01', 'CTRL-PRIV-04', 'CTRL-AI-01',
        ]);
    });
});

describe('what ships', () => {
    it('is the 56 controls with their old numbers, and three new ones', () => {
        const old = DOMAINS.flatMap((d) => [1, 2, 3, 4].map((n) => `CTRL-${d}-0${n}`));
        expect(old).toHaveLength(56);
        expect(SHIPPED.controls.map((c) => c.id).sort()).toEqual([...old, 'CTRL-APP-05', 'CTRL-AI-05', 'CTRL-AI-06'].sort());
    });

    it('every control says what a repo shows and what none can, and has something that must succeed in its test', () => {
        expect(SHIPPED.controls.length).toBeGreaterThan(0);
        for (const c of SHIPPED.controls) {
            expect(Array.isArray(c.repo_signals), c.id).toBe(true);
            expect(c.not_in_a_repo.length, c.id).toBeGreaterThan(0);
            expect(c.verification.positive_control.length, c.id).toBeGreaterThan(20);
            expect(c.requirement_ids.length, c.id).toBeGreaterThan(0);
        }
    });

    it('no two controls share a text that is meant for one', () => {
        for (const field of ['method', 'positive_control'] as const) expect(new Set(SHIPPED.controls.map((c) => c.verification[field])).size, field).toBe(SHIPPED.controls.length);
    });

    it.each(['APP', 'TENANT', 'DATA', 'IAM', 'AI', 'DETECT'])('an agent can look in a repo for each control of %s but the ones named here', (domain) => {
        const blind = SHIPPED.controls.filter((c) => domainOf(c.id) === domain && c.repo_signals.length === 0).map((c) => c.id);
        expect(SHIPPED.controls.some((c) => domainOf(c.id) === domain)).toBe(true);
        expect(blind).toEqual([]);
    });

    it('the sources are each control\'s own, not one list for a domain', () => {
        for (const domain of DOMAINS) {
            const lists = SHIPPED.controls.filter((c) => domainOf(c.id) === domain).map((c) => [...c.source_ids].sort().join());
            expect(new Set(lists).size, domain).toBeGreaterThan(1);
        }
    });

    it('one that cites something that changes says when to look again, and no later than its source', () => {
        const recheck = new Map(SHIPPED.sources.filter((s) => s.volatile).map((s) => [s.id, s.recheck_by!]));
        const late = SHIPPED.controls.flatMap((c) => c.source_ids.filter((s) => recheck.has(s) && !(c.volatile && c.recheck_by! <= recheck.get(s)!)).map((s) => `${c.id} ${s}`));
        expect(recheck.size).toBeGreaterThan(0);
        expect(late).toEqual([]);
    });

    it('our own judgement is said as such', () => {
        const own = SHIPPED.sources.filter((s) => s.origin === 'genie');
        expect(own.map((s) => s.id)).toEqual(['SRC-GENIE']);
        expect(SHIPPED.controls.some((c) => c.source_ids.length === 1 && c.source_ids[0] === 'SRC-GENIE')).toBe(true);
    });
});

describe('controls, corrected: a test cannot do the harm it looks for', () => {
    it('backups: canary copies, the key as well as the copy, and the mode of the lock', () => {
        expect(plan('CTRL-BCDR-02')).toMatch(/canary.*never.*real/is);
        expect(plan('CTRL-BCDR-02')).toMatch(/key/i);
        expect(control('CTRL-BCDR-02').implementation).toMatch(/lock.*mode|mode.*lock/i);
    });

    it('release: a canary that does nothing, never at production, and somebody who may deploy it', () => {
        expect(plan('CTRL-APP-03')).toMatch(/canary.*(not|never).*production/is);
        expect(control('CTRL-APP-03').verification.positive_control).toMatch(/may deploy/i);
        expect(control('CTRL-APP-03').implementation).toMatch(/fork/i);
        expect(control('CTRL-APP-03').implementation).toMatch(/admin/i);
    });

    it('tenants: two synthetic ones, every kind of route, and the same acts at home succeed', () => {
        expect(control('CTRL-TENANT-01').verification.synthetic_target).toMatch(/two synthetic tenants/i);
        expect(control('CTRL-TENANT-01').verification.method).toMatch(/batch.*websocket.*file/i);
        expect(control('CTRL-TENANT-01').verification.positive_control).toMatch(/own tenant/i);
        expect(control('CTRL-TENANT-02').implementation).toMatch(/BYPASSRLS.*own/i);
    });

    it('limits: not on what customers share, and by the cloud provider\'s rules', () => {
        expect(control('CTRL-TENANT-04').verification.method).toMatch(/provider.*rules/i);
        expect(control('CTRL-TENANT-04').verification.synthetic_target).toMatch(/no customer/i);
    });

    it('logs: a synthetic stream, and the try is itself logged', () => {
        expect(control('CTRL-DETECT-02').verification.synthetic_target).toMatch(/synthetic/i);
        expect(control('CTRL-DETECT-02').verification.method).toMatch(/logged/i);
        expect(control('CTRL-DETECT-01').implementation).toMatch(/reads? of sensitive.*logs themselves/i);
        expect(control('CTRL-DETECT-01').verification.method).toMatch(/line break/i);
    });

    it('leaving a supplier: a credential made for the test', () => {
        expect(control('CTRL-VENDOR-04').verification.synthetic_target).toMatch(/credential made for the test/i);
    });

    it('restoring: nothing goes out, deletions are replayed, and the copy is destroyed', () => {
        const text = JSON.stringify(control('CTRL-BCDR-03'));
        expect(text).toMatch(/outbound/i);
        expect(text).toMatch(/deletions again/i);
        expect(text).toMatch(/destroyed/i);
    });
});

describe('controls, corrected: what a test shows', () => {
    it('sign-in: phishing-resistant where it matters, and a weaker factor fails too', () => {
        expect(control('CTRL-IAM-01').implementation).toMatch(/require phishing-resistant/i);
        expect(control('CTRL-IAM-01').verification.method).toMatch(/SMS/);
        expect(control('CTRL-IAM-01').verification.method).toMatch(/API key/i);
    });

    it('leavers: the credentials that outlive the account', () => {
        expect(plan('CTRL-IAM-02')).toMatch(/SSH key/);
        expect(control('CTRL-IAM-02').verification.method).toMatch(/when/i);
    });

    it('customers\' sign-in: never by email, passwords by the present NIST text, API keys that end', () => {
        const { implementation, verification } = control('CTRL-IAM-03');
        expect(implementation).toMatch(/issuer and subject.*never.*email/i);
        expect(implementation).toMatch(/no regular change of passwords/i);
        expect(implementation).toMatch(/API keys.*expire/i);
        expect(verification.method).toMatch(/same email/i);
    });

    it('secrets are also changed on a schedule, keys the provider owns are said to be so', () => {
        expect(control('CTRL-DATA-03').implementation).toMatch(/schedule/i);
        expect(control('CTRL-DATA-03').implementation).toMatch(/not.*passwords/i);
        expect(control('CTRL-DATA-02').verification.method).toMatch(/provider owns/i);
        expect(control('CTRL-DATA-02').verification.method).toMatch(/host name/i);
    });

    it('inventory and patches are sampled from what is live, not from what is known', () => {
        expect(control('CTRL-GOV-01').verification.method).toMatch(/live/i);
        expect(control('CTRL-CLOUD-03').verification.method).toMatch(/KEV/);
        expect(control('CTRL-CLOUD-03').implementation).toMatch(/approved vendor.*PCI DSS/i);
        expect(control('CTRL-CLOUD-02').verification.method).toMatch(/new resource/i);
    });

    it('cloud: metadata service, public storage, names that point nowhere', () => {
        const { implementation } = control('CTRL-CLOUD-01');
        expect(implementation).toMatch(/metadata/i);
        expect(implementation).toMatch(/public.*storage|storage.*public/i);
        expect(implementation).toMatch(/DNS/);
    });

    it('a regression test is shown to go red, and a release gate to bind', () => {
        expect(plan('CTRL-APP-01')).toMatch(/goes red/i);
        expect(control('CTRL-APP-02').verification.method).toMatch(/protected branch/i);
        expect(control('CTRL-APP-02').verification.synthetic_target).toMatch(/never a real secret/i);
    });

    it('a penetration test has an answer for who asks for one', () => {
        expect(control('CTRL-APP-04').answers?.map((a) => a.answer).join(' ')).toMatch(/Safeguards Rule.*continuous monitoring/i);
    });

    it('developer machines keep tokens out of plain files and agents in a sandbox', () => {
        expect(control('CTRL-ENDPOINT-02').implementation).toMatch(/plain files.*agents.*sandbox/i);
    });

    it('the FTC program has sign-in and encryption, HIPAA has logs and backups, the outside scan has one control', () => {
        const supports = (id: ControlId, req: RequirementId) => control(id).requirement_ids.includes(req);
        expect(supports('CTRL-IAM-01', 'REQ-SAFEGUARDS-PROGRAM') && supports('CTRL-DATA-02', 'REQ-SAFEGUARDS-PROGRAM')).toBe(true);
        expect(supports('CTRL-DETECT-01', 'REQ-HIPAA-SAFEGUARDS') && supports('CTRL-BCDR-02', 'REQ-HIPAA-SAFEGUARDS')).toBe(true);
        expect(SHIPPED.controls.filter((c) => c.requirement_ids.includes('REQ-PCI-ASV')).map((c) => c.id)).toEqual(['CTRL-CLOUD-03']);
    });
});

describe('AI and the software supply chain', () => {
    it('each AI control but the inventory cites a source about the security of AI', () => {
        const about = new Set(['SRC-OWASP-LLM01', 'SRC-OWASP-LLM02', 'SRC-OWASP-LLM06', 'SRC-OWASP-LLM08', 'SRC-OWASP-LLM10', 'SRC-OWASP-AGENTIC', 'SRC-OWASP-RAG', 'SRC-OWASP-AGENTS', 'SRC-OWASP-MCP', 'SRC-OWASP-INJECTION', 'SRC-MCP-PRACTICES', 'SRC-MCP-TOOLS', 'SRC-MCP-AUTH', 'SRC-NCSC-INJECTION', 'SRC-NIST-600-1', 'SRC-OWASP-MODEL-OPS']);
        const ai = SHIPPED.controls.filter((c) => domainOf(c.id) === 'AI');
        expect(ai).toHaveLength(6);
        expect(ai.filter((c) => !c.source_ids.some((s) => about.has(s))).map((c) => c.id)).toEqual([]);
        for (const s of about) expect(SHIPPED.sources.map((x) => x.id), s).toContain(s);
    });

    it('MCP servers: tokens for this server only, descriptions are not to be trusted, a change is seen', () => {
        const { title, implementation, verification } = control('CTRL-AI-05');
        expect(title).toMatch(/MCP/);
        expect(implementation).toMatch(/issued for (this|that|the) server.*never pass/i);
        expect(implementation).toMatch(/descriptions.*untrusted/i);
        expect(verification.method).toMatch(/another server.*description/i);
        expect(verification.synthetic_target).toMatch(/never a real connector/i);
    });

    it('hidden instructions: the tools are tested without the model, and a clean run is no proof', () => {
        expect(control('CTRL-AI-06').title).toMatch(/prompt injection/i);
        expect(control('CTRL-AI-06').verification.method).toMatch(/how often/i);
        expect(control('CTRL-AI-06').not_in_a_repo.join(' ')).toMatch(/clean run/i);
        expect(control('CTRL-AI-03').verification.method).toMatch(/without the model/i);
    });

    it('retrieval is judged by what was fetched, not by what the model says', () => {
        expect(control('CTRL-AI-02').verification.method).toMatch(/ids? of the documents.*not.*answer/i);
    });

    it('the supply chain: lockfile, pinned actions, install scripts, and who may publish', () => {
        const { implementation } = control('CTRL-APP-05');
        for (const part of [/lockfile/i, /commit SHA/, /install scripts/i, /phishing-resistant/i, /provenance/i, /days old/i]) expect(implementation).toMatch(part);
    });
});
