/**
 * Every setting this kg knows and the kind of value it takes (bead knowle-eq0modt): F7 names a key that is not here, F8 a value of
 * another kind. Both only say so: what kg does with the value stays as it is. `kg settings set` refuses to write either.
 */
import { OLD_NAMES } from './config.js';
import { hasSecretWord, isSecretValue } from './secrets.js';

interface Kind { says: string; ok(v: unknown): boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A calendar day written YYYY-MM-DD: the parser rolls 02-30 over to March, so the day must read back as written. */
const isDate = (v: string): boolean => { const t = Date.parse(`${v}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(t) && new Date(t).toISOString().startsWith(v); };
const isPattern = (v: string): boolean => { try { new RegExp(v); return true; } catch { return false; } };
const oneOf = (...words: string[]): Kind => ({ says: words.map(w => `"${w}"`).join(' or '), ok: v => words.includes(v as string) });

const TEXT: Kind = { says: 'a text', ok: v => typeof v === 'string' };
const NAME: Kind = { says: 'a text that is not empty', ok: v => typeof v === 'string' && v.trim() !== '' };
const SWITCH: Kind = { says: 'true or false', ok: v => typeof v === 'boolean' };
const NUMBER: Kind = { says: 'a number', ok: v => typeof v === 'number' };
const FROM_ZERO: Kind = { says: 'a number of 0 or more', ok: v => typeof v === 'number' && v >= 0 };
const SECONDS: Kind = { says: 'a number above 0', ok: v => typeof v === 'number' && v > 0 };
const ROUNDS: Kind = { says: 'a whole number of 1 or more', ok: v => Number.isInteger(v) && (v as number) >= 1 };
const TEXTS: Kind = { says: 'a list of texts', ok: v => Array.isArray(v) && v.every(x => typeof x === 'string') };
const GROUP: Kind = { says: 'a group of settings', ok: isObj };
/** Read by nothing any more, left in old files: no line. */
const RETIRED: Kind = { says: '', ok: () => true };

/** One entry per setting. Below an entry nothing is checked: the names under `pr.runners` and `agents.launchers` are the team's own, F6 checks `pr.approvals`. */
export const SETTING_KINDS: ReadonlyMap<string, Kind> = new Map(Object.entries({
  'pr.version': NUMBER, 'pr.enabled': SWITCH, 'pr.target_branch': NAME, 'pr.remote': NAME, 'pr.body_footer': TEXT,
  'pr.epic_reviewer.runner': NAME, 'pr.epic_reviewer.model': NAME, 'pr.epic_reviewer.timeout_seconds': SECONDS, 'pr.epic_reviewer.max_rounds': ROUNDS,
  'pr.output_reviewer.runner': NAME, 'pr.output_reviewer.model': NAME, 'pr.output_reviewer.timeout_seconds': SECONDS, 'pr.output_reviewer.max_rounds': ROUNDS,
  'pr.code_validator.runner': NAME, 'pr.code_validator.model': NAME, 'pr.code_validator.timeout_seconds': SECONDS, 'pr.code_validator.required': SWITCH,
  'pr.gate.accepted_status': TEXTS, 'pr.gate.require_bead_ref': SWITCH,
  'pr.evidence.tail_lines': FROM_ZERO, 'pr.hosts.github': TEXTS, 'pr.hosts.gitlab': TEXTS,
  'pr.grounding.min_confidence': NUMBER, 'pr.grounding.architect_docs': TEXTS,
  'pr.runners': GROUP, 'pr.approvals': GROUP, 'agents.launchers': GROUP,
  'pr.gate.modes': RETIRED, 'pr.handover': RETIRED, 'pr.hotfix': RETIRED,
  'links.ticket_pattern': { says: 'a text that is a valid search pattern', ok: v => typeof v === 'string' && isPattern(v) },
  'links.refs_only_since': { says: 'a date like "2026-12-10"', ok: v => typeof v === 'string' && isDate(v) },
  'links.ignore_paths': TEXTS, 'links.text_paths': TEXTS, 'links.source_paths': TEXTS,
  'links.sweep_files': NUMBER, 'links.code_min_score': NUMBER, 'links.code_relative_floor': NUMBER, 'links.meaning_floor': NUMBER,
  'links.git_timeout_ms': NUMBER, 'links.hub_chunk_beads': NUMBER, 'links.knowledge_floor': NUMBER,
  'modules.coverage': oneOf('on', 'off'), 'modules.impact': oneOf('on', 'off'), 'modules.pre_edit': oneOf('off', 'card', 'warn'),
  'modules.import_graph.path': NAME, 'modules.import_graph.command': TEXT,
} satisfies Record<string, Kind>));

/** The kind of a key; an old name takes the kind of its new name. */
const kindOf = (key: string): Kind | undefined => {
  const news = Object.hasOwn(OLD_NAMES, key) ? OLD_NAMES[key] : null;
  return news ? (news.length ? SETTING_KINDS.get(news[0]) : RETIRED) : SETTING_KINDS.get(key);
};
/** Each group above a setting (`pr`, `pr.gate`), the old names included. */
const groupsAbove = (keys: string[]): string[] => keys.flatMap(k => k.split('.').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('.')));
const GROUPS = new Set(groupsAbove([...SETTING_KINDS.keys(), ...Object.keys(OLD_NAMES)]));
/** What a wrong name may stand for: a setting that is still read and the groups above one; a retired name or group is never offered. */
const IN_USE = [...SETTING_KINDS].filter(([, kind]) => kind !== RETIRED).map(([k]) => k);
const SUGGESTED = [...new Set([...IN_USE, ...groupsAbove(IN_USE)])];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/**
 * The known name of the same group a wrong one most likely stands for: two letters away at most (one in a name shorter than six), or
 * the wrong one is its beginning; null when none is that close.
 */
function closest(key: string): string | null {
  const at = key.lastIndexOf('.') + 1;
  const name = key.slice(at);
  const near = SUGGESTED.filter(k => k.lastIndexOf('.') + 1 === at && k.startsWith(key.slice(0, at))).map(k => k.slice(at))
    .map(k => ({ k, d: k.startsWith(name) ? 0 : distance(name, k) })).sort((x, y) => x.d - y.d)[0];
  return near && near.d <= (name.length < 6 ? 1 : 2) ? key.slice(0, at) + near.k : null;
}

const HIDDEN = '<hidden>';
/** A name as a line or a finding shows it, asked as F3 asks: a name may hold dots, and one secret part hides the whole name. */
const shownName = (name: string): string => (isSecretValue(name) || name.split('.').some(p => hasSecretWord(p) || isSecretValue(p)) ? HIDDEN : name);
/** The names of a key as a line or a finding shows them; nothing is shown behind a hidden one. */
export const shownPath = (names: readonly string[]): string => {
  const out = names.map(shownName);
  const at = out.indexOf(HIDDEN);
  return (at < 0 ? out : out.slice(0, at + 1)).join('.');
};

/** A value as a line shows it: a group or a list only by its kind, a secret not at all, a long text cut. */
function shown(v: unknown, kind: Kind): string {
  if (Array.isArray(v)) return kind === TEXTS ? 'a list with other values' : 'a list';
  if (isObj(v)) return 'a group';
  if (isSecretValue(v)) return HIDDEN;
  const s = JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

/** `key` is the shown form (`shownPath`): it goes into messages and `--json`. `names`, as they stand in the file, only tell keys apart. */
export interface Unfit { rule: 'F7' | 'F8'; names: string[]; key: string; text: string; fix: string }

/** The unknown keys (F7) and the values of the wrong kind (F8) of one layer. `top` holds the sections a settings file may have. */
export function unfitSettings(layer: Record<string, unknown>, top: readonly string[]): Unfit[] {
  const out: Unfit[] = [];
  const found = (rule: Unfit['rule'], names: string[], text: string, fix: string): void => { out.push({ rule, names, key: shownPath(names), text, fix }); };
  const unknown = 'correct or remove it, or update kg if a newer kg wrote it';
  const visit = (names: string[], v: unknown): void => {
    const key = names.join('.');
    // a name in a file may hold dots: what lies below an entry that is not looked into or a retired one is not judged
    if (groupsAbove([key]).some(above => [GROUP, RETIRED].includes(kindOf(above)!))) return;
    const shownAs = shownPath(names);
    const kind = kindOf(key) ?? (GROUPS.has(key) ? GROUP : undefined);
    if (!kind) {
      const near = shownAs === key ? closest(key) : null;
      found('F7', names, `${shownAs} is not a setting this kg knows${near ? `; closest: ${near}` : ''}`, unknown);
    } else if (!kind.ok(v)) {
      found('F8', names, `${shownAs} must be ${kind.says}, not ${shown(v, kind)}`, 'correct or remove it');
    } else if (GROUPS.has(key) && !SETTING_KINDS.has(key)) {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) visit([...names, k], x);
    }
  };
  for (const [k, v] of Object.entries(layer)) {
    if (top.includes(k)) visit([k], v);
    else found('F7', [k], `${shownName(k) === k ? `"${k}"` : shownName(k)} is not a group of settings this kg knows (${top.join(', ')})`, unknown);
  }
  return out;
}
