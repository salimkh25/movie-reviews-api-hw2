import { escapeRegex } from '../../utils/escapeRegex';

const LATIN = '[A-Za-zÀ-ɏ0-9]';

/**
 * Finds a quote in the review and returns it exactly as the author wrote it, or null if it isn't there.
 * Models change letter case, line breaks and curly quotes when copying, so those differences are ignored.
 * An English quote must match whole words ("act" isn't in "fact"). Hebrew is exempt, because it attaches
 * words like "and" and "the" to the next word, so a good quote often starts inside a written word.
 */
export function groundQuote(text: string, quote: string): string | null {
  const wanted = quote.trim();
  if (!/[\p{L}\p{N}]/u.test(wanted)) return null; // empty, or punctuation only
  const pattern = escapeRegex(wanted).replace(/\s+/g, '\\s+').replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]');
  const before = new RegExp(`^${LATIN}`).test(wanted) ? `(?<!${LATIN})` : '';
  const after = new RegExp(`${LATIN}$`).test(wanted) ? `(?!${LATIN})` : '';
  return new RegExp(before + pattern + after, 'i').exec(text)?.[0] ?? null;
}
