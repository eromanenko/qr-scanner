/**
 * Returns a normalized http:// or https:// URL string if the input is a safe web URL,
 * otherwise returns null.
 *
 * @param {string} text
 * @returns {string | null}
 */
export function getSafeHttpUrl(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/\s/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}
