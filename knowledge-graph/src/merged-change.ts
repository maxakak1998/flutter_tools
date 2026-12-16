/**
 * The address of a merged change in another repository (dogfood item 55): the third proof a bead can close with,
 * next to a passing packet and a stated reason. One parser for the client (src/close-gate.ts) and the daemon
 * (src/tools/issue.ts). It checks the form only; the KG never asks the host whether the change is merged (D12).
 */

export const MERGED_CHANGE_FORMS = 'http(s)://<host>/<owner>/<name>/pull/<n> or http(s)://<host>/<group>/.../<name>/-/merge_requests/<n>';

export interface MergedChange {
  /** The address as stored: user name, password and everything after the number removed. */
  address: string;
  /** The address up to the repository (no `/pull/<n>` or `/-/merge_requests/<n>` tail): what `repoPath` compares. */
  repoUrl: string;
}

const ADDRESS = /^(https?):\/\/(?:[^@/\s]+@)?([^/\s?#@]+)\/((?:[^/\s?#]+\/)+?)(pull|-\/merge_requests)\/(\d+)(?:[/?#].*)?$/;

/** The parsed address, or null when it is not one of the two forms. */
export function parseMergedChange(raw: string): MergedChange | null {
  const m = ADDRESS.exec(raw.trim());
  if (!m) return null;
  const [, scheme, host, path, kind, n] = m;
  const segments = path.split('/').filter(Boolean);
  if (segments.some(s => s === '-')) return null;
  if (kind === 'pull' ? segments.length !== 2 : segments.length < 2) return null;
  const repoUrl = `${scheme}://${host}/${segments.join('/')}`;
  return { address: `${repoUrl}/${kind}/${n}`, repoUrl };
}

/** The refusal line for an address of neither form. */
export function badMergedChange(raw: string): string {
  return `merged_change "${raw.trim().slice(0, 120)}" is not the address of a merged change | fix: give a ${MERGED_CHANGE_FORMS}`;
}
