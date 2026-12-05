/**
 * RFC-0054 §2: the prompt's budget unit. UTF-8 bytes ÷ 4, rounded up: deterministic, no
 * tokenizer, Worker-safe. A unit for the ratchet, not a promise about any model; `build-eval`
 * records real input tokens next to it, and the caps come down if the ratio passes 1.25.
 */
const encoder = new TextEncoder();

export const utf8Length = (text: string): number => encoder.encode(text).length;
export const estimateTokens = (text: string): number => Math.ceil(utf8Length(text) / 4);

/** The caps for the built-in catalog, in estimated tokens. Theme blocks are outside them. */
export const PROMPT_CAPS = { index: 1200, core: 5000, chunk: 400 } as const;
