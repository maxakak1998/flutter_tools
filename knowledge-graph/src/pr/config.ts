/**
 * The `pr` section (spec 5, 5.0): built-in defaults and the policy of every key.
 * `gate.modes` has no default here and no effect: every packet has every file (decision 311b346c).
 * `gate.require_bead_ref` is rule B5 of the links design (6.1): default true, locked.
 */

export const PR_DEFAULTS = {
  version: 1,
  target_branch: 'main',
  steps: { validate: { runner: 'claude' }, review: { runner: 'claude' } },
  /** The independent Epic and output-contract review (Epic knowle-mpwa6d9). */
  reviewer: { timeout_seconds: 600 },
  validator: { timeout_seconds: 1500, max_diff_bytes: 400000 },
  gate: { require_validation: false, accepted_status: ['pass'], require_bead_ref: true },
  remote: 'origin',
  evidence: { tail_lines: 20 },
  /** Extra host names `kg pr export` treats as GitHub (gh) or GitLab (glab) when it prints the host command. */
  hosts: { github: [] as string[], gitlab: [] as string[] },
  grounding: { min_confidence: 0.5, architect_docs: [] as string[] },
  runners: {} as Record<string, unknown>,
};

/** Only the shared file (or the default) decides these; any other layer is ignored with F2. */
export const LOCKED_KEYS = [
  'pr.gate.modes', 'pr.target_branch', 'pr.remote',
  'pr.gate.accepted_status', 'pr.gate.require_bead_ref', 'pr.grounding.min_confidence', 'pr.grounding.architect_docs',
];
/** Another layer may turn these on, never off. */
export const STRICTER_ONLY_KEYS = ['pr.gate.require_validation'];
/** Used from any layer, but listed by F2 and recorded as an override when not from shared. */
export const LISTED_PREFIXES = ['pr.runners.', 'pr.steps.', 'agents.launchers.'];

export type KeyPolicy = 'locked' | 'stricter_only' | 'listed' | 'normal';

const under = (key: string, prefix: string): boolean => key === prefix || key.startsWith(`${prefix}.`);

export function policyOf(key: string): KeyPolicy {
  if (LOCKED_KEYS.some(p => under(key, p))) return 'locked';
  if (STRICTER_ONLY_KEYS.includes(key)) return 'stricter_only';
  if (LISTED_PREFIXES.some(p => key.startsWith(p))) return 'listed';
  return 'normal';
}

/** The key an override is reported under: `pr.runners.<name>`, `pr.steps.<step>.<k>`, `agents.launchers.<family>`. */
export function overrideKeyOf(key: string): string {
  if (key.startsWith('pr.runners.') || key.startsWith('agents.launchers.')) return key.split('.').slice(0, 3).join('.');
  return key;
}
