/**
 * [PB-7] A rule id (B2, X0, E5 ...) in command output: the id at the start of a word, followed by a space, a colon or the end.
 * A bare `text.includes('B2')` also matches a random temporary folder name such as /tmp/kg-epic-check-cB2y8A/work and fails
 * (or passes) by luck; the output of a rule is always `<ID> <file or subject>` or `(<ID>)`.
 */
export function hasRule(text: string, id: string): boolean {
  return new RegExp(`(^|[\\s;(,])${id}( |:|\\)|,|$)`, 'm').test(text);
}

/** True when `text` holds no rule `id` (the K2 check of change-name-test). */
export function lacksRule(text: string, id: string): boolean {
  return !new RegExp(id).test(text);
}
