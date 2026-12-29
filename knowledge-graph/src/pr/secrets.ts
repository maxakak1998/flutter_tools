/** The test of rule F3: whether a name or a value of a settings file may be a key itself. F7 and F8 ask it before they show one. */
const SECRET_PREFIXES = ['sk-', 'ghp_', 'github_pat_', 'glpat-', 'xoxb-', 'AKIA', 'AIza', 'eyJ'];
const SECRET_WORDS = new Set(['key', 'token', 'secret', 'password']);

/** Words of a key, split at `_`, `-` and case changes: `api_token` -> api, token; `maxTokens` -> max, tokens. */
export function keyWords(key: string): string[] {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/).filter(Boolean);
}

export const hasSecretWord = (name: string): boolean => keyWords(name).some(w => SECRET_WORDS.has(w));

export const isSecretValue = (v: unknown): boolean => typeof v === 'string' && SECRET_PREFIXES.some(p => v.startsWith(p));
