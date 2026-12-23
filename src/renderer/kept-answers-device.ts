import type { AnswersPort } from './kept-answers.js';

/** Where the Dashboard's and the phone's drafts are kept (Tynn #1250). Nowhere yet. */
export const ANSWERS_KEY = 'genie.question-answers';
export function browserAnswers(_storage: Storage, _delayMs = 300): AnswersPort & { flush(): void } { return { load: async () => ({}), save: () => {}, flush: () => {} }; }
