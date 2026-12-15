/** A review answer in the shipped format (REVIEW_PROMPT.md "Required Output"), for tests. */
export function reviewAnswer(a: { status?: string; issues?: string[] } = {}): string {
  return [
    '### Review Result', `Status: ${a.status ?? 'PASS'}`, '',
    '### Findings', ...(a.issues?.length ? a.issues : ['None.']), '',
    '### Final Summary', 'Work can start on this text.', '',
  ].join('\n');
}
