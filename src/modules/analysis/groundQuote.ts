import { escapeRegex } from '../../utils/escapeRegex';

/**
 * Finds a quote in the review and returns it exactly as the author wrote it, or null if it isn't there.
 * Models change letter case, line breaks and curly quotes when copying, so those differences are ignored.
 */
export function groundQuote(text: string, quote: string): string | null {
  const wanted = quote.trim();
  if (!/[\p{L}\p{N}]/u.test(wanted)) return null; // empty, or punctuation only
  const pattern = escapeRegex(wanted).replace(/\s+/g, '\\s+').replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]');
  return new RegExp(pattern, 'i').exec(text)?.[0] ?? null;
}
