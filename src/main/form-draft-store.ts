import type { FormWords } from '../core/form-drafts.js';

export const FORM_DRAFTS_DELAY_MS = 300;

export class FormDraftStore {
    static open(_home: string, _options: { log?: (line: string) => void; delayMs?: number } = {}): FormDraftStore { return new FormDraftStore(); }
    all(): Record<string, Record<string, FormWords>> { return {}; }
    save(_host: string, _key: string, _words: FormWords | null): void {}
    flush(): void {}
}
