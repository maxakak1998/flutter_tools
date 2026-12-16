/** A bead's description cap (PR spec 8.3): an Epic of any realistic length; a guard against a pasted document. */
export const ISSUE_DESCRIPTION_MAX = 30000;

/** The one refusal line of an over-cap description: the MCP schema, both daemon handlers and `kg change bead write` print it. */
export function descriptionCapLine(length: number): string {
  return `description is ${length.toLocaleString('en-US')} characters, over the limit of ${ISSUE_DESCRIPTION_MAX.toLocaleString('en-US')} | fix: shorten the Epic`;
}

/** Throws the refusal line when a description is over the cap (length counts UTF-16 units, as the schema's max does). */
export function assertDescriptionCap(description: string | undefined): void {
  if (description !== undefined && description.length > ISSUE_DESCRIPTION_MAX) throw new Error(descriptionCapLine(description.length));
}
