import { TynnTooOldLatch } from '../core/tynn-too-old.js';

/**
 * This Genie host's one "too old for Tynn" state (Tynn #1106): the Tynn account and the relay's own Tynn calls write the
 * same latch, so a 426 on any route is one state. Tests hand the account and the relay their own latch.
 */
export const HOST_TYNN_TOO_OLD = new TynnTooOldLatch();
