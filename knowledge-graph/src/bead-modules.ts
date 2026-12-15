/**
 * A bead's modules (Epic knowle-nwzd3t9): module ids kept as tags `module:<ID>` on the bead, so they sync with the chunk
 * and need no new field. Pure helpers shared by the issue tools, the pre-edit hook and `kg prime`.
 */
export const MODULE_TAG = 'module:';
const MODULE_ID = /^M\d+$/i;

/** A module id as stored and compared: trimmed, upper case. Null when it is not `M<digits>`. */
export function normalizeModuleId(id: string): string | null {
  const t = id.trim();
  return MODULE_ID.test(t) ? t.toUpperCase() : null;
}

/** The module ids a tag list names (`module:<id>`, any case), upper case, in number order, no duplicates. */
export function modulesOfTags(tags: readonly string[] | null | undefined): string[] {
  const ids = (tags ?? []).filter(t => t.startsWith(MODULE_TAG)).map(t => normalizeModuleId(t.slice(MODULE_TAG.length))).filter((x): x is string => !!x);
  return [...new Set(ids)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** The ids of a tool argument, normalized and deduplicated; throws a message naming the first bad one. */
export function parseModuleIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of ids) {
    const id = normalizeModuleId(String(raw));
    if (!id) throw new Error(`Invalid module id "${raw}" | fix: a module id is M followed by digits, as in module.yaml (M03)`);
    if (!out.includes(id)) out.push(id);
  }
  return out.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** `tags` with its module tags replaced by `ids`. */
export function withModuleTags(tags: readonly string[] | null | undefined, ids: readonly string[]): string[] {
  return [...(tags ?? []).filter(t => !t.startsWith(MODULE_TAG)), ...ids.map(id => `${MODULE_TAG}${id}`)];
}

/** The dated line a widening adds to the bead's description. */
export function widenLine(date: string, ids: readonly string[], reason: string): string {
  return `Modules widened on ${date} to ${ids.join(', ')}: ${reason}`;
}
