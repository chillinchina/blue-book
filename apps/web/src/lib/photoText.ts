/** Maximum characters a generator text box accepts. */
export const PHOTO_TEXT_LIMIT = 80_000;

/**
 * Join the text read from several photos chosen in one go.
 * Empty parts and exact repeats are skipped, so the same page is not added twice.
 */
export function combinePhotoText(snippets: string[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const snippet of snippets) {
    const clean = snippet.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    parts.push(clean);
  }
  return parts.join("\n\n");
}

/**
 * Add text read from photos below the text that is already in the box.
 * Typed or edited text is kept, and the result stays under the text box limit.
 */
export function appendPhotoText(current: string, addition: string): string {
  const next = addition.trim();
  const existing = current.trim();
  if (!next) return existing.slice(0, PHOTO_TEXT_LIMIT);
  if (!existing || existing === next) return next.slice(0, PHOTO_TEXT_LIMIT);
  return `${existing}\n\n${next}`.slice(0, PHOTO_TEXT_LIMIT);
}
