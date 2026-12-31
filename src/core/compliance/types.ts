/**
 * THE COMPLIANCE RECORDS (Tynn #504), pure. What Genie knows about obligations, as typed records and not as documents:
 * short records with stable ids, which a page draws, an agent reads through a tool and a Flow fills in.
 *
 * Genie never says that anybody meets an obligation. A record says what a rule is, whom it is for, what a control does
 * and what evidence would show it; whether it holds for THIS workspace is never in a record. validate.ts holds the
 * content to that, and to its links, sources and dates; graph.ts derives the graph.
 *
 * - **The fields are snake_case**: a record is what the tool answers with, as it is.
 * - **A link is written once, on the record that knows it**: a requirement names its obligation, a control the
 *   requirements it supports, a guide what each step uses, a form what it is about. The other direction is derived, so
 *   the two can never disagree, and a kind of record can ship before the kinds that will link to it.
 */

/** `YYYY-MM-DD`. */
export type IsoDate = string;

export type ObligationId = `OBL-${string}`;
export type RequirementId = `REQ-${string}`;
export type ControlId = `CTRL-${string}`;
export type GuideId = `GUIDE-${string}`;
export type FormId = `FORM-${string}`;
export type SourceId = `SRC-${string}`;
export type RecordId = ObligationId | RequirementId | ControlId | GuideId | FormId | SourceId;

/**
 * When the record was last checked against its sources, and whether it is expected to change. `volatile` is asked of
 * every record, so nobody forgets to say; a volatile one says when to look again (past it, an answer says so).
 */
export type Dated =
    | { readonly as_of: IsoDate; readonly volatile: false; readonly recheck_by?: never }
    | { readonly as_of: IsoDate; readonly volatile: true; readonly recheck_by: IsoDate };

/**
 * A sentence that uses one of the words Genie never claims with (claims.ts), and why it is not a claim:
 * - `denies`: it says something is NOT so ("The scheme never calls a product certified.");
 * - `asks`: it is a question ("Are you certified?");
 * - `quotes`: the word is inside double quotes, somebody else's;
 * - `rule`: it says whom a law or scheme leaves out, or what it calls a thing. Never about the reader or a repo.
 */
export interface NotAClaim {
    /** The whole sentence, exactly as the record has it. */
    readonly sentence: string;
    readonly because: 'denies' | 'asks' | 'quotes' | 'rule';
}

/** A question people really ask, with its answer ("Is this report a certification?"). */
export interface Answer {
    readonly ask: string;
    /** It stands alone: whoever reads it may have asked in other words, or the other way round. */
    readonly answer: string;
    readonly source_ids: readonly SourceId[];
    /** What a question may speak of beyond `ask` and still be the same one: "Is a SOC 2 REPORT a certification?" */
    readonly also_with?: readonly string[];
    /** The records that hold what the answer distinguishes: which form, which clock, which change is on the way. */
    readonly see?: readonly (ObligationId | RequirementId | ControlId)[];
    /** What the answer rests on thinly, or does not cover: a page that would not open, a law nobody looked at. */
    readonly limits?: string;
}

interface Common {
    readonly title: string;
    readonly not_claims?: readonly NotAClaim[];
}

type Sourced = Common &
    Dated & {
        readonly source_ids: readonly SourceId[];
        readonly answers?: readonly Answer[];
    };

/**
 * A yes/no question that decides whether an obligation applies. EVERY one must be a yes for it to apply; one no rules it
 * out and `no_means` is the reason shown; one nobody answered leaves it unresolved. Alternatives ("established there, or
 * selling there") are one question. Obligations may share a question: the same id, then the same words.
 */
export interface DecidingQuestion {
    readonly id: `Q-${string}`;
    readonly ask: string;
    readonly no_means: string;
}

/** One clock: who must tell whom, from when, by when. */
export interface Deadline {
    readonly who: string;
    readonly trigger: string;
    readonly notify: string;
    readonly within: string;
    readonly source_ids: readonly SourceId[];
}

export type ObligationNature = 'law' | 'contract' | 'attestation' | 'certification' | 'voluntary';

/**
 * What an obligation is for, said to somebody who has never heard of it (Tynn #1658): behind the ? of the page. Everyday words, facts
 * only from what it cites, and never whether the reader needs it: that is for the questions, and for them.
 */
export interface PlainWords {
    readonly what: string;
    /** What kind of thing it is: a law, a report, advice. */
    readonly kind: string;
    readonly why: string;
    readonly leave: string;
    readonly source_ids: readonly SourceId[];
}

/** One framework, law or scheme. */
export type Obligation = Sourced & {
    readonly id: ObligationId;
    readonly nature: ObligationNature;
    /** Other names people use for it, besides the title ("ISO 27001"): a question is understood by them (ask.ts). */
    readonly also_called?: readonly string[];
    readonly summary: string;
    readonly applies_to: string;
    readonly plain: PlainWords;
    readonly questions: readonly DecidingQuestion[];
    readonly deadlines: readonly Deadline[];
};

/** One thing an obligation asks for, in our words. A selection, never the whole text of the obligation. */
export type Requirement = Sourced & {
    readonly id: RequirementId;
    readonly obligation_id: ObligationId;
    /** Where in the source it stands ("Article 33"). */
    readonly locator: string;
    readonly summary: string;
    /**
     * Why this one stays as it is although its obligation is expected to change, or a text it cites is about to: what
     * the pending change leaves alone. Without a reason such a requirement is volatile too.
     */
    readonly steady?: string;
};

/** The domains, by the middle part of a control's id (`CTRL-IAM-02`). */
export const CONTROL_DOMAINS = {
    GOV: 'Governance, risk and assets',
    IAM: 'Identity and access',
    APP: 'Application security',
    TENANT: 'Tenant isolation',
    DATA: 'Data, encryption, keys and secrets',
    CLOUD: 'Infrastructure and network',
    ENDPOINT: 'Endpoints and remote work',
    PEOPLE: 'People and training',
    VENDOR: 'Suppliers and supply chain',
    DETECT: 'Logging and detection',
    IR: 'Incident response',
    BCDR: 'Continuity and recovery',
    PRIV: 'Privacy operations',
    AI: 'AI features, agents and tools',
} as const;

/** A PERSON's test plan, never an instruction to an agent: plans.ts holds its words to that. */
export interface TestPlan {
    /** What the person does, told and not ordered ("A person signs in as ..."). */
    readonly method: string;
    /** What it is run against, so that a control that fails harms nobody ("two synthetic tenants"). */
    readonly synthetic_target: string;
    /** What must succeed in the same run: a test where everything is refused shows nothing. */
    readonly positive_control: string;
    /** Whether the person must authorize it first: always, when it does more than read. */
    readonly needs_your_go: boolean;
}

export type Control = Sourced & {
    readonly id: ControlId;
    readonly implementation: string;
    readonly evidence: string;
    /** Proposed, never a rule. */
    readonly cadence: string;
    /** What an agent can look for in a repo. None: a repo shows nothing about it, a person has to say. */
    readonly repo_signals: readonly string[];
    /** What no repo can show about it. */
    readonly not_in_a_repo: readonly string[];
    readonly verification: TestPlan;
    readonly requirement_ids: readonly RequirementId[];
};

/** The fields of a form that a step fills. The form need not be in the step's `refs` too. */
export interface Fills {
    readonly form_id: FormId;
    readonly keys: readonly string[];
}

/** What to do, said to the person. An agent reads it too: it may prepare any step, and does what needs a go only with one. */
export interface GuideStep {
    readonly title: string;
    /** Never a legal deadline, amount or article: those are in the records it names, once. */
    readonly text: string;
    /** Whether the person must say yes first: always, when the step changes something or tells somebody outside. */
    readonly needs_your_go: boolean;
    readonly refs: readonly (ObligationId | RequirementId | ControlId | GuideId | FormId)[];
    readonly fills?: readonly Fills[];
}

/**
 * A task somebody has ("A customer sent a security questionnaire"), step by step. When something it names is expected to
 * change, so is the guide, and it is looked at again no later.
 */
export type Guide = Sourced & {
    readonly id: GuideId;
    readonly when: string;
    readonly steps: readonly GuideStep[];
};

export type FormField = {
    /** What a Flow fills it by; unique in the form. */
    readonly key: string;
    readonly label: string;
    readonly help?: string;
    readonly required: boolean;
    /** A decision, an approval, or what was really sent: a Flow or an agent leaves it open. */
    readonly person_only?: boolean;
} & ({ readonly type: 'text' | 'list' | 'date' } | { readonly type: 'choice'; readonly options: readonly string[] });

/** A blank report a person or a Flow fills in, once for each thing it is about: a question, a control, a clock. */
export type Form = Sourced & {
    readonly id: FormId;
    readonly purpose: string;
    readonly fields: readonly FormField[];
    readonly about: readonly (ObligationId | RequirementId | ControlId)[];
};

/**
 * Where something was read, or `genie`: our own engineering judgement, said as such instead of dressed with a citation
 * that does not carry it. An obligation, a requirement and a deadline need a published one.
 */
export type Source = Common &
    Dated & { readonly id: SourceId } & (
        | {
              readonly origin: 'published';
              readonly publisher: string;
              readonly url: string;
              /** How much of it was read. */
              readonly read: 'full' | 'part' | 'summary' | 'secondary';
              readonly limits?: string;
              /**
               * The texts this one would change: a proposal, or something adopted that does not count yet. Named here
               * and not on the text itself, so one line makes every obligation and requirement that cites it say so.
               * It goes when the change is in force and the records say what holds then.
               */
              readonly amends?: readonly SourceId[];
          }
        | { readonly origin: 'genie'; readonly basis: string }
    );

export interface ComplianceContent {
    readonly obligations: readonly Obligation[];
    readonly requirements: readonly Requirement[];
    readonly controls: readonly Control[];
    readonly guides: readonly Guide[];
    readonly forms: readonly Form[];
    readonly sources: readonly Source[];
}

export type ComplianceKind = keyof ComplianceContent;
export type ComplianceRecord = ComplianceContent[ComplianceKind][number];

export const COMPLIANCE_KINDS: readonly ComplianceKind[] = ['obligations', 'requirements', 'controls', 'guides', 'forms', 'sources'];
