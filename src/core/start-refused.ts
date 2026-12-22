/**
 * A START THAT DID NOT GO AHEAD, and why. `held` (Tynn #1159, issue #846): nothing is wrong. The agent waits for its CLI to
 * be checked or updated and starts by itself when that is done, so it is drawn as progress, never as an error. The host that
 * holds it says so beside the words; nobody reads the words to tell. Absent = refused, and from a host that does not say it.
 */
export interface StartRefused { ok: false; reason: string; held?: true }
