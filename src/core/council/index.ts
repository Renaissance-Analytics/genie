/**
 * THE COUNCIL CORE (Tynn #863, spec #499 revision 5): the records, their schemas, the canonical form, signatures, the
 * tally and the presets. Pure: no storage, transport or UI, and nothing imported from outside this folder but
 * node:crypto. Genie ships the framework; every rule comes from the charter and the workflow a council's owner wrote.
 *
 * schemas/, presets/ and vectors/ are the contract another implementation (myagents.tel) pins, byte for byte.
 * A window imports validate.ts, presets.ts or types.ts by themselves: digest.ts, sign.ts and tally.ts need node:crypto.
 */
export * from './types.js';
export { CanonicalError, canonicalize, parseCouncilJson, type CanonicalFault } from './canonical.js';
export { approachDigest, digest, recordDigest } from './digest.js';
export { COST_RULES, PRESETS, type Preset } from './presets.js';
export { generateKey, keyIdOf, publicKeyOf, signRecord, signText, verifyRecord, verifyText, type CouncilKey, type VerifyFailure, type VerifyResult } from './sign.js';
export { quorumWeight, tally, type CastBallot, type Round, type RoundResult, type Seat, type SeatResult, type TallyInput, type TallyReason, type TallyResult } from './tally.js';
export { SCHEMAS, WORKFLOW_V2, isInstant, validateRecord, workflowRecord, type ValidateOptions } from './validate.js';
