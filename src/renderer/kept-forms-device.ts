import type { FormsPort } from './kept-forms.js';

export const FORMS_KEY = 'genie.form-drafts';
export function browserForms(_storage: Storage, _delayMs = 300): FormsPort & { flush(): void } { return { load: async () => ({}), save: () => {}, flush: () => {} }; }
export function deviceForms(): FormsPort | null { return null; }
