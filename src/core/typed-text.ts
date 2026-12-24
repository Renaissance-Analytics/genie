/**
 * WHAT BECOMES OF EVERY TYPED WORD (Tynn #1287; the owner: typed text is never lost). Every field a person can type in, by file,
 * and what is done with it. test/typed-text-list-1287.test.ts reads the renderer and holds this list to it: a new field is named
 * here or the test is red.
 *
 * - `kept`: on this computer's disk until it is sent, cleared or cancelled; it survives a restart.
 * - `open`: for as long as its form is open, whatever changes meanwhile, and after a no. Not kept further YET: their number may
 *   only go down.
 * - `file`: the text of a file or a flow, which its own editor holds as unsaved.
 * - `address`: where a page is; what is typed stays while the field has the cursor.
 * - `search`: a search or a filter. Not kept.
 * - `secret`: a password, a code, a pass or a key. Never kept, in memory or on disk.
 */
export type TypedText = 'kept' | 'open' | 'file' | 'address' | 'search' | 'secret';

export const TYPED_TEXT: Readonly<Record<string, Readonly<Record<string, TypedText>>>> = {
};
