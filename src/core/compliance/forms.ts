import type { Form } from './types.js';

export type Filled = Readonly<Record<string, string | readonly string[]>>;
export interface FilledCheck { readonly wrong: readonly { readonly key: string; readonly says: string }[]; readonly open: readonly string[] }
/** Stand-in, so that the tests fail for what is missing and not on an import. */
export const checkFilled = (_form: Form, _filled: Filled, _by: 'flow' | 'person'): FilledCheck => ({ wrong: [], open: [] });
