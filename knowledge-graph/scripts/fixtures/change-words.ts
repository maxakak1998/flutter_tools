/**
 * The search of AC-2 (Epic knowle-nxvw46h): the words, and the K1 to K3 strings that are allowed in any file.
 * Shared by scripts/change-flow-words-test.ts (source and text files) and scripts/change-name-test.ts (what the commands print).
 */

/** The AC-2 words, any letter case. `\bpr\b` also covers `PR flow`, `PR-flow` and `kg pr`; `PRs` and `pull request` are added. */
export const WORDS = /\bpr\b|\bprs\b|pull request/gi;

/** K1 to K3: strings allowed in any file (case-sensitive), as patterns. */
export const ANY_FILE: RegExp[] = [
  // K1: BR-5 kept names
  /\bsrc\/pr\b[A-Za-z0-9_./-]*/g,
  /(?:\.knowledge-graph\/)?state\/pr(?:-abandoned)?\/?/g,
  /\bpr-abandoned\b/g,
  /["'`]pr["'`]/g,                       // the settings key as a quoted string
  /\bpr section\b/g,
  /\bpr\.[a-z_]+(?:\.[a-z_]+)*/g,        // pr.<key>
  /\bPR_BODY(?:\.roles\.json|\.md)?/g,
  /\bpr_body\b/g,
  /\bkg-pr-gate(?:\.sh|:)?/g,
  // K2: other paths, markers and program-read values
  /\bpr-templates\b/g,
  /\bpr-flow\.md\b/g,
  /\bkg-rule-marker-pr-flow\b/g,
  /\bkg-pr-flow:(?:begin|end)\b/g,
  /\.claude\/skills\/kg-pr-flow\b/g,
  /\bkg-pr-(?:packet|run|retire|verdict|feedback)\/1\b/g,
  /\bpr-(?:step-dropped|step|findings|finding)\b/g,
  /\bassets\/pr\b/g,
  /\bscripts\/(?:fixtures\/)?pr-[A-Za-z0-9*._-]*/g,
  /\b2026-12-09-ai-pr-flow-[a-z0-9-]*\.md\b/g,
  /- PR:/g,
  /<PR URL>/g,
  // K3: hosting site commands
  /\bgh pr(?: [a-z-]+)?/g,
  /\bglab mr [a-z-]+/g,
  /\/pulls\b/g,
  /\bmerge_request\b/g,
  /\*"pr "\*/g,
];


/** A text with the K1 to K3 strings removed; the AC-2 words are matches of WORDS in what is left. */
export function withoutAllowed(text: string): string {
  let t = text;
  for (const re of ANY_FILE) t = t.replace(re, ' ');
  return t;
}
