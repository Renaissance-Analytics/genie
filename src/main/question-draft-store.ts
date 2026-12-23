import type { QuestionDraft, QuestionDrafts } from '../core/question-drafts.js';

/** What the person has written in a question and not sent, on this device (Tynn #1250). Nothing is written to disk yet. */
export class QuestionDraftStore {
    static open(_home: string, _options: { log?: (line: string) => void; delayMs?: number } = {}): QuestionDraftStore { return new QuestionDraftStore(); }
    of(_surface: string): QuestionDrafts { return {}; }
    under(_prefix: string): Record<string, QuestionDrafts> { return {}; }
    save(_surface: string, _id: string, _draft: QuestionDraft | null): void {}
    flush(): void {}
}
