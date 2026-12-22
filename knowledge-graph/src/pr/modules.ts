/**
 * Map paths to architecture-doc modules (spec 11.1). No YAML dependency: reads `id`,
 * `name` and the `owns` block list in the form the architect-docs generator writes.
 * Also the one glob matcher of src/pr (owns globs).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

export interface ModuleInfo {
  id: string;
  name: string;
  moduleYaml: string;
  contractYaml: string;
  decisionsDir: string;
  owns: string[];
  /** One sentence: what the module is for ('' when module.yaml has none). */
  purpose: string;
  /** The `responsibilities.does_not` list ([] when module.yaml has none). */
  doesNot: string[];
}

export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function globMatch(glob: string, path: string): boolean {
  return globToRegExp(glob).test(path);
}

/** `configured` (relative folders) when non-empty, else every docs/<x>/ holding arch-kit.yaml. */
export function architectDocFolders(root: string, configured: string[]): string[] {
  if (configured.length > 0) return configured;
  const docs = join(root, 'docs');
  if (!existsSync(docs)) return [];
  return readdirSync(docs)
    .filter(n => statSync(join(docs, n)).isDirectory() && existsSync(join(docs, n, 'arch-kit.yaml')))
    .sort()
    .map(n => `docs/${n}`);
}

function scalar(text: string, key: string): string {
  const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text);
  return m ? m[1].trim().replace(/^"(.*)"$/, '$1') : '';
}

function ownsList(text: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^owns:/.test(l));
  if (start === -1 || /\[\s*\]/.test(lines[start])) return [];
  const owns: string[] = [];
  for (const l of lines.slice(start + 1)) {
    const m = /^\s+-\s+"?([^"]+?)"?\s*$/.exec(l);
    if (!m) break;
    owns.push(m[1]);
  }
  return owns;
}

/** The items of the block list that follows `<key>:` (any indent), e.g. `does_not:`; the list ends at the first non-item line. */
function blockList(text: string, key: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex(l => new RegExp(`^\\s*${key}:\\s*$`).test(l));
  if (start === -1) return [];
  const items: string[] = [];
  for (const l of lines.slice(start + 1)) {
    const m = /^\s+-\s+"?([^"]+?)"?\s*$/.exec(l);
    if (!m) break;
    items.push(m[1]);
  }
  return items;
}

/** The module.yaml of every M<digits> folder under each docs folder, in folder then name order (the module template is not one). */
export function moduleYamlFiles(root: string, folders: string[]): Array<{ rel: string; abs: string }> {
  const files: Array<{ rel: string; abs: string }> = [];
  for (const folder of folders) {
    const abs = join(root, folder);
    if (!existsSync(abs)) continue;
    for (const dir of readdirSync(abs).filter(n => /^M\d+/.test(n)).sort()) {
      const yamlPath = join(abs, dir, 'module.yaml');
      if (existsSync(yamlPath)) files.push({ rel: `${folder}/${dir}`, abs: yamlPath });
    }
  }
  return files;
}

export function readModules(root: string, folders: string[]): ModuleInfo[] {
  return moduleYamlFiles(root, folders).map(({ rel, abs }) => {
    const text = readFileSync(abs, 'utf-8');
    return {
      id: scalar(text, 'id'), name: scalar(text, 'name'),
      moduleYaml: `${rel}/module.yaml`, contractYaml: `${rel}/contract.yaml`, decisionsDir: `${rel}/decisions/`,
      owns: ownsList(text),
      purpose: scalar(text, 'purpose'), doesNot: blockList(text, 'does_not'),
    };
  });
}

export function ownsPath(m: ModuleInfo, path: string): boolean {
  const include = m.owns.filter(g => !g.startsWith('!'));
  const exclude = m.owns.filter(g => g.startsWith('!')).map(g => g.slice(1));
  return include.some(g => globMatch(g, path)) && !exclude.some(g => globMatch(g, path));
}

export function mapPaths(mods: ModuleInfo[], paths: string[]): { modules: { module: ModuleInfo; paths: string[] }[]; unowned: string[] } {
  const result = mods.map(module => ({ module, paths: [] as string[] }));
  const unowned: string[] = [];
  for (const p of paths) {
    const hits = result.filter(r => ownsPath(r.module, p));
    if (hits.length === 0) unowned.push(p);
    for (const h of hits) h.paths.push(p);
  }
  return { modules: result.filter(r => r.paths.length > 0), unowned };
}
