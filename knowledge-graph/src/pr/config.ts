/**
 * The `pr` section (spec 5, 5.0): built-in defaults and the policy of every key.
 * `gate.modes` has no default here and no effect: every packet has every file (decision 311b346c).
 * `gate.require_bead_ref` is rule B5 of the links design (6.1): default true, locked.
 */

export const APPROVAL_POINTS = ['epic', 'output', 'handover', 'release'] as const;
export type ApprovalPoint = (typeof APPROVAL_POINTS)[number];
export type ApprovalWho = 'agent' | 'owner';
/** What `kg change ask` can ask: the four points, and `recheck` (repeat-stop.ts), which is the person's always and no key of `pr.approvals`. */
export type AskPoint = ApprovalPoint | 'recheck';
/** The way the question `recheck` proposes. */
export type RecheckChoice = { way: 'split'; ids: string[] } | { way: 'limit'; sentence: string } | { way: 'go-on' };

export const PR_DEFAULTS = {
  version: 1,
  target_branch: 'main',
  /** The three checkers, each named by its job, with the runner, model and limits it starts with (Epic knowle-8n6fcpe). */
  epic_reviewer: { runner: 'claude', model: 'opus', timeout_seconds: 600, max_rounds: 4 },
  output_reviewer: { runner: 'claude', model: 'opus', timeout_seconds: 600, max_rounds: 3 },
  code_validator: { runner: 'claude', model: 'opus', timeout_seconds: 1500, required: false },
  gate: { accepted_status: ['pass'], require_bead_ref: true },
  remote: 'origin',
  /** A closing line written at the end of the exported change body, inside the measured size; '' = none. */
  body_footer: '',
  evidence: { tail_lines: 20 },
  /** Extra host names `kg pr export` treats as GitHub (gh) or GitLab (glab) when it prints the host command. */
  hosts: { github: [] as string[], gitlab: [] as string[] },
  grounding: { min_confidence: 0.5, architect_docs: [] as string[] },
  runners: {} as Record<string, unknown>,
  /** Owner approval points (board-approvals): `owner` (unset epic, handover) needs an approved record, `agent` (unset output, release) none. */
  approvals: { epic: 'owner', output: 'agent', handover: 'owner', release: 'agent' } as Record<ApprovalPoint, ApprovalWho>,
};

/** Only the shared file (or the default) decides these; any other layer is ignored with F2. */
export const LOCKED_KEYS = [
  'pr.gate.modes', 'pr.target_branch', 'pr.remote',
  'pr.gate.accepted_status', 'pr.gate.require_bead_ref', 'pr.grounding.min_confidence', 'pr.grounding.architect_docs',
  'modules.coverage',
  'modules.import_graph',
  'modules.impact',
];
/** Another layer may turn these on, never off. */
export const STRICTER_ONLY_KEYS = ['pr.code_validator.required'];
/** Another layer may raise these from `agent` to `owner`, never lower them (`pr.approvals.<point>`). */
export const OWNER_ONLY_PREFIX = 'pr.approvals.';
/** Used from any layer, but listed by F2 and recorded as an override when not from shared. */
export const LISTED_PREFIXES = ['pr.runners.', 'agents.launchers.'];
/** The runner and model of each checker are listed too (exact keys). */
export const CHECKER_ROLES = ['epic_reviewer', 'output_reviewer', 'code_validator'] as const;
/** The settings key of each field of each role's block, written out so a search finds every key by its full name. */
const ROLE_KEYS: Record<(typeof CHECKER_ROLES)[number], Record<string, string>> = {
  epic_reviewer: { runner: 'pr.epic_reviewer.runner', model: 'pr.epic_reviewer.model', timeout_seconds: 'pr.epic_reviewer.timeout_seconds', max_rounds: 'pr.epic_reviewer.max_rounds' },
  output_reviewer: { runner: 'pr.output_reviewer.runner', model: 'pr.output_reviewer.model', timeout_seconds: 'pr.output_reviewer.timeout_seconds', max_rounds: 'pr.output_reviewer.max_rounds' },
  code_validator: {
    runner: 'pr.code_validator.runner', model: 'pr.code_validator.model', timeout_seconds: 'pr.code_validator.timeout_seconds',
    required: 'pr.code_validator.required',
  },
};
export const roleKey = (role: (typeof CHECKER_ROLES)[number], field: string): string => ROLE_KEYS[role][field];
export const LISTED_KEYS = CHECKER_ROLES.flatMap(r => [roleKey(r, 'runner'), roleKey(r, 'model')]);

/**
 * The one table of old names (Epic knowle-8n6fcpe, BR-8): each old dotted key and the new keys it stands for. Every reader,
 * writer, migration and docs test uses it; old names stay readable with no end date. An empty list is a retired key:
 * readers drop it without a line and `kg init` removes it (knowle-u1n678b).
 */
export const OLD_NAMES: Record<string, string[]> = {
  'pr.steps.review.runner': ['pr.epic_reviewer.runner', 'pr.output_reviewer.runner'],
  'pr.reviewer.timeout_seconds': ['pr.epic_reviewer.timeout_seconds', 'pr.output_reviewer.timeout_seconds'],
  'pr.steps.validate.runner': ['pr.code_validator.runner'],
  'pr.runners.claude.model': ['pr.code_validator.model'],
  'pr.validator.timeout_seconds': ['pr.code_validator.timeout_seconds'],
  'pr.validator.max_diff_bytes': [],
  'pr.code_validator.max_diff_bytes': [],
  'pr.gate.require_validation': ['pr.code_validator.required'],
};

export type KeyPolicy = 'locked' | 'stricter_only' | 'owner_only' | 'listed' | 'normal';

const under = (key: string, prefix: string): boolean => key === prefix || key.startsWith(`${prefix}.`);

export function policyOf(key: string): KeyPolicy {
  if (LOCKED_KEYS.some(p => under(key, p))) return 'locked';
  if (STRICTER_ONLY_KEYS.includes(key)) return 'stricter_only';
  if (key.startsWith(OWNER_ONLY_PREFIX)) return 'owner_only';
  if (LISTED_KEYS.includes(key) || LISTED_PREFIXES.some(p => key.startsWith(p))) return 'listed';
  return 'normal';
}

/** The key an override is reported under: `pr.runners.<name>`, `pr.<role>.runner|model`, `agents.launchers.<family>`. */
export function overrideKeyOf(key: string): string {
  if (key.startsWith('pr.runners.') || key.startsWith('agents.launchers.')) return key.split('.').slice(0, 3).join('.');
  return key;
}
