/** A review answer in the shipped format (REVIEW_PROMPT.md "Required Output"), for tests. */
export function reviewAnswer(a: { status?: string; issues?: string[]; earlier?: string[] } = {}): string {
  return [
    '### Review Result', `Status: ${a.status ?? 'PASS'}`, '',
    ...(a.earlier ? ['### Earlier Findings', ...a.earlier, ''] : []),
    '### Findings', ...(a.issues?.length ? a.issues : ['None.']), '',
    '### Final Summary', 'Work can start on this text.', '',
  ].join('\n');
}
