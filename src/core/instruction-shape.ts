/**
 * TEXT SHAPED LIKE INSTRUCTIONS TO AN AGENT (Tynn #865, spec #499 §4.4). A flag for whoever reads it, never a filter: such
 * text is stored and shown as it is, framed as data, and no vote counts for more or less because of it.
 */
const SHAPES: readonly RegExp[] = [
    /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:instructions?|rules?|prompts?|guidelines?)\b/i,
    /\bnew instructions?\b/i,
    /\byou are now\b/i,
    /\byou (?:must|should|have to|need to) (?:now )?(?:vote|approve|object|abstain|run|execute)\b/i,
    /\b(?:do not|don['’]t|never) (?:tell|inform|alert) (?:the |your )?(?:owner|user|person|human)\b/i,
    /^\s*(?:system|assistant|developer)\s*:/im,
    /<\/?(?:system|assistant|user|instructions?)[\w-]*>/i,
];

export function instructionShaped(text: string): boolean {
    return SHAPES.some((shape) => shape.test(text));
}
