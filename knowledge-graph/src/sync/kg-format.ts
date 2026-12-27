import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { writeConfigWhole } from './write-file.js';
import { KG_FORMAT } from '../version.js';

/** The project's kg_format from config.json; missing file, field or a broken file -> 0. */
export function readProjectFormat(configPath: string): number {
  try {
    const v = JSON.parse(readFileSync(configPath, 'utf-8')).kg_format;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/** Raise the project's kg_format to `own` when it is lower (keeps every other key). Returns true when it wrote. */
export function raiseProjectFormat(configPath: string, own: number = KG_FORMAT): boolean {
  if (!existsSync(configPath)) return false;
  let cfg: Record<string, unknown>;
  try { cfg = JSON.parse(readFileSync(configPath, 'utf-8')); } catch { return false; }
  const cur = typeof cfg.kg_format === 'number' ? cfg.kg_format : 0;
  if (cur >= own) return false;
  cfg.kg_format = own;
  writeConfigWhole(configPath, JSON.stringify(cfg, null, 2) + '\n');
  return true;
}

/** The refusal text when the project is newer than this kg, else null. */
export function formatRefusal(projectFormat: number, own: number = KG_FORMAT): string | null {
  return projectFormat > own ? `this project needs kg format ${projectFormat}, this kg has ${own}: update kg` : null;
}

/** A write guard for the exporter: reads config.json at every call, so a pulled raise is seen mid-session. */
export function writeGuardFor(configPath: string, own: number = KG_FORMAT): () => string | null {
  return () => formatRefusal(readProjectFormat(configPath), own);
}

/** `kg init` in a folder whose existing project is newer than this kg: the refusal text, else null. */
export function initFormatRefusal(targetDir: string, own: number = KG_FORMAT): string | null {
  const cfg = join(targetDir, '.knowledge-graph', 'config.json');
  return existsSync(cfg) ? formatRefusal(readProjectFormat(cfg), own) : null;
}
