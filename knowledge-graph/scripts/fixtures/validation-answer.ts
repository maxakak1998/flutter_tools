/** A Validation answer in the shipped format (VALIDATION_PROMPT.md "Required Output"), for tests. */
export type RowSpec = [string, string, string];
export const ALL_ROWS: RowSpec[] = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'].map(id => [`[${id}] requirement ${id}`, 'PASS', 'proved by the captured run']);
export function answer(a: { status?: string; rows?: RowSpec[]; issues?: string[]; missing?: string[] } = {}): string {
  return [
    '### Validation Result', `Status: ${a.status ?? 'PASS'}`, '',
    '### Requirement Validation', '| Requirement | Result | Evidence / Reason |', '| --- | --- | --- |',
    ...(a.rows ?? ALL_ROWS).map(r => `| ${r.join(' | ')} |`), '',
    '### Issues Found', ...(a.issues?.length ? a.issues : ['None.']), '',
    '### Missing Evidence', ...(a.missing?.length ? a.missing.map(m => `* ${m}`) : ['None.']), '',
    '### Final Summary', 'The change satisfies the contract and can go to QA.', '',
  ].join('\n');
}
