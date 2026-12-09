/**
 * Output shapes of KG links (spec docs/superpowers/specs/2026-12-09-kg-links-design.md section 7).
 * Sub-project L1 holds only the prime line of 7.4; later sub-projects add the JSON and text shapes.
 */

/** The `kg prime` line that keeps the `Refs:` commit-trailer habit for the session's bead. */
export function refsPrimeLine(ref: string): string {
  return `Commits on this branch end with: Refs: ${ref}`;
}
