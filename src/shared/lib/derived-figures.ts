/**
 * Whether a named figure was derived for this process.
 *
 * `derived_figures` is produced by `public.job_card_derived_figures` and its
 * entries carry a parenthetical for scrap — "scrap_entry.weight_kg (side trim)"
 * — so a prefix match is what identifies a figure rather than equality. Kept
 * next to the tag because the two are always used together, and a caller that
 * hand-rolls this match will eventually hand-roll it wrongly.
 */
export function isDerived(derivedFigures: readonly string[] | null, figure: string): boolean {
  if (derivedFigures === null) return false
  return derivedFigures.some((d) => d === figure || d.startsWith(`${figure} `))
}
