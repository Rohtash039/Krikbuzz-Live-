// Checks LLM text against the facts it was given. Anything unsupported is discarded.
import { ALL_PLAYERS } from '../sim/players.js';

const WORDS = ['zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
  'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred'];
const VALUES = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  30, 40, 50, 60, 70, 80, 90, 100];

export function numbersIn(text) {
  const found = (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  const lower = text.toLowerCase();
  WORDS.forEach((word, i) => {
    if (new RegExp(`\\b${word}s?\\b`).test(lower)) found.push(VALUES[i]);
  });
  return found;
}

/** Player names (or name parts) mentioned in `text` that are not in `allowed`. */
export function strangers(text, allowed) {
  const ok = new Set(allowed.filter(Boolean).flatMap((n) => n.split(' ')));
  return ALL_PLAYERS.flatMap((n) => n.split(' '))
    .filter((part) => !ok.has(part) && new RegExp(`\\b${part}\\b`).test(text));
}

export function isGrounded(text, { numbers, names }) {
  return numbersIn(text).every((n) => numbers.includes(n)) && strangers(text, names).length === 0;
}
