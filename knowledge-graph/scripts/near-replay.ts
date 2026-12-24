#!/usr/bin/env npx tsx
/**
 * How often does `near` hold the note a recorded store replaced? (bead knowle-aut3ugg)
 *
 * <data folder> holds one c_<project>.json per project: { stores: [{ t, tool, input, result }], corpus: { id: note } },
 * recorded tool calls of a month and the notes their queries returned. Per project: one temp database, the real
 * embedder (Ollama, bge-m3), notes and stores in time order. A store that named a replaced note runs without
 * supersedes_id and is linked afterwards with handleLink. Prints counts only: no note text, no project name.
 *
 * Exit 0 only when 48 stores named a replaced note and at least 36 of them list it under `near`.
 * Run by hand: npx tsx scripts/near-replay.ts <data folder>   (not part of the suite)
 */
import { readFileSync, readdirSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { createStorage } from '../src/storage/interface.js';
import { Embedder } from '../src/engine/embedder.js';
import { Linker } from '../src/engine/linker.js';
import { loadConfig } from '../src/config.js';
import { handleStore } from '../src/tools/store.js';
import { handleDecisionRecord } from '../src/tools/decision.js';
import { handleLink } from '../src/tools/link.js';
import type { StoreResult } from '../src/types.js';
import { tempDir } from './fixtures/test-cleanup.js';

const TOTAL = 48;
const AT_LEAST = 36;

interface Store { t: number; tool: 'decision_record' | 'knowledge_store'; input: any; result: { id: string; duplicate_of?: string } }
interface Note { summary: string; content: string; category: string | null; domain: string | null; created_at: string }

const folder = process.argv[2];
if (!folder) { console.error('usage: npx tsx scripts/near-replay.ts <data folder>'); process.exit(2); }

const config = loadConfig();
const embedder = new Embedder(config.ollama.url, config.ollama.model, 5000);

let named = 0;
let found = 0;
let linksRefused = 0;
let replayed = 0;
let fewer = 0;
const sizes: number[] = [];
const notReplayed: string[] = [];

/** The answer as the client sends it (src/client.ts). */
const sent = (data: unknown): number => JSON.stringify({ ok: true, data }, null, 2).length;

const files = readdirSync(folder).filter(f => /^c_.*\.json$/.test(f)).sort();
for (const [p, file] of files.entries()) {
  const { stores, corpus } = JSON.parse(readFileSync(join(folder, file), 'utf-8')) as { stores: Store[]; corpus: Record<string, Note> };
  const root = realpathSync(tempDir('kg-near-replay-'));
  const storage = await createStorage('kuzu', join(root, 'knowledge'));
  const linker = new Linker(storage, embedder);
  const newId = new Map<string, string>(); // recorded id -> id in this database
  const made = new Set(stores.filter(s => !s.result.duplicate_of).map(s => s.result.id));
  const events = [
    ...Object.entries(corpus).filter(([id]) => !made.has(id)).map(([id, note]) => ({ t: Date.parse(note.created_at) / 1000, id, note, store: undefined as Store | undefined })),
    ...stores.map(store => ({ t: store.t, id: store.result.id, note: undefined as Note | undefined, store })),
  ].sort((a, b) => a.t - b.t);

  let n = 0;
  for (const { id, note, store } of events) {
    if (note) {
      await storage.createChunk({
        id, sync_id: id, content: note.content, summary: note.summary, embedding: await embedder.embed(note.content || note.summary),
        source: null, category: note.category ?? 'fact', domain: note.domain ?? 'replay', importance: 'medium', layer: 'core-knowledge',
        keywords: [], entities: [], tags: id.startsWith('archive-') ? ['archived'] : [], version: 1, confidence: 0.5,
        validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, created_at: note.created_at,
      } as any);
      newId.set(id, id);
      continue;
    }
    const s = store!;
    n++;
    const target: string | undefined = s.input.supersedes_id;
    if (target) named++;
    let result: StoreResult;
    try {
      const i = s.input;
      result = s.tool === 'decision_record'
        ? await handleDecisionRecord(storage, embedder, linker, i.content, i.summary, i.domain, i.keywords ?? [], i.importance, undefined, i.rationale)
        : await handleStore(storage, embedder, linker, i.content, { ...i.metadata, keywords: i.metadata.keywords ?? [] });
    } catch (e) {
      notReplayed.push(`project ${p + 1} store ${n}: ${(e as Error).message}`);
      continue;
    }
    replayed++;
    newId.set(s.result.id, result.id);

    const category = s.tool === 'decision_record' ? 'decision' : s.input.metadata.category;
    if (!result.duplicate_of && ['decision', 'rule', 'fact'].includes(category)) {
      const { near, ...rest } = result;
      sizes.push(sent(result) - sent(rest));
      if ((near?.notes.length ?? 0) < 3) fewer++;
    }

    if (!target) continue;
    const olds = [...newId.keys()].filter(k => k.startsWith(target) && newId.get(k) !== result.id);
    if (olds.length !== 1) {
      notReplayed.push(`project ${p + 1} store ${n}: the replaced note is ${olds.length ? 'ambiguous' : 'not in the recorded data before the store'}`);
      continue;
    }
    const older = newId.get(olds[0])!;
    if (result.near?.notes.some(line => line.startsWith(`${older.slice(0, 8)} `))) found++;
    try {
      await handleLink(storage, result.id, older, 'supersedes', s.input.rationale ?? 'replay');
    } catch {
      linksRefused++;
    }
  }
  await storage.close();
  rmSync(root, { recursive: true, force: true });
  console.error(`project ${p + 1} of ${files.length} replayed`);
}

console.log(`stores replayed: ${replayed}`);
console.log(`stores that named a replaced note: ${named}`);
console.log(`replaced note listed under near: ${found} of ${named} (${named ? Math.round((100 * found) / named) : 0}%), at least ${AT_LEAST} of ${TOTAL} needed`);
console.log(`near size over ${sizes.length} decision, rule and fact stores: mean ${Math.round(sizes.reduce((a, b) => a + b, 0) / (sizes.length || 1))}, largest ${Math.max(0, ...sizes)} characters`);
console.log(`of those, stores with fewer than three notes: ${fewer}`);
console.log(`links refused by knowledge_link: ${linksRefused}`);
console.log(`stores not replayed: ${notReplayed.length}`);
for (const line of notReplayed) console.log(`  ${line}`);
process.exit(named === TOTAL && found >= AT_LEAST ? 0 : 1);
