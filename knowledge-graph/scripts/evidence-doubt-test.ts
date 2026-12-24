#!/usr/bin/env npx tsx
/**
 * evidence-doubt (knowle-d129tsb): a refute names its evidence kind; `reality`/`owner` hide a note in one call, `reasoning`
 * only leaves a doubt line. Parts (arguments; none = all): A the pure model, B the handler, evolve/store/promote and the
 * dashboard trigger, C storage on both backends and an old database, D the tool results and the lists, E the words of the
 * skills and the rule, F the hook and terminal texts. New modules are loaded inside each case, so a missing one fails that
 * case and never stops the file. `guard` cases pass on the old code by design. Parts B (daemon cases), D and F need
 * `npm run build`. Temp folders and a fake Ollama only.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { loadConfig } from '../src/config.js';
import { handleValidate } from '../src/tools/validate.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { handleStore } from '../src/tools/store.js';
import { handleLifeStore } from '../src/tools/life-store.js';
import { handlePromote } from '../src/tools/promote.js';
import { handleList } from '../src/tools/list.js';
import { handleIssueShow, handleIssueBriefs, handleIssueCreate, handleIssueOrphans, handleIssueRelatedBase } from '../src/tools/issue.js';
import { handleStateCheckpoint, handleStateResume } from '../src/tools/state-checkpoint.js';
import { Retriever } from '../src/engine/retriever.js';
import { Linker } from '../src/engine/linker.js';
import { computeConfirmation } from '../src/engine/confidence.js';
import { classifyError } from '../src/client.js';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';
import { makeRepo, commitAll } from './fixtures/pr-git.js';
import { exportChunkToFile } from '../src/sync/export.js';
import type { FakeOllamaControl } from './fake-ollama.js';
import { endInput } from './fixtures/child-input.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
/** One case: a throw (a missing module or function on the old code) fails this case only, under its own name. */
async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try { await fn(); } catch (e) { assert(false, name, `threw: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`); }
}
const parts = process.argv.slice(2);
const wanted = (p: string): boolean => parts.length === 0 || parts.includes(p);

const V = async (): Promise<any> => import('../src/verdicts.js' as string);
const learning = loadConfig().learning;
const mark = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 8);
const el = (kind: string, action: string, at: string, content: string, text = 'why', by = 'agent:s0'): string => `${kind}|${action}|${by}|${at}|${mark(content)}|${text}`;
const T0 = '2026-12-20T10:00:00.000Z';

const vec = (k: number, s = 1): number[] => { const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0); v[0] = s; v[k] = Math.sqrt(Math.max(0, 1 - s * s)) || (k === 0 ? s : 0); return v; };
const Q = vec(0);

/** A chunk written straight into storage; `v` (verdicts) is ignored by the old code, which has no column. */
async function mk(S: IStorage, id: string, over: Record<string, unknown> = {}): Promise<void> {
  await S.createChunk({
    id, sync_id: id, content: `Text of ${id}`, summary: `Summary of ${id}`, embedding: vec(1 + (createHash('sha256').update(id).digest()[0] % 900), 0.9), source: '', category: 'decision',
    domain: 'ed', importance: 'medium', layer: 'core-knowledge', keywords: ['ed'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
    created_at: '2026-12-10T10:00:00Z', ...over,
  } as any);
}
async function withStorage(label: string, fn: (S: IStorage, dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `kg-doubt-${label}-`)));
  const S = await createStorage('kuzu', join(dir, 'db', 'knowledge'));
  try { await fn(S, dir); } finally { await S.close(); rmSync(dir, { recursive: true, force: true }); }
}
const embedder = { embed: async () => Q } as any;
const linker = { relinkChunk: async () => [], linkNewChunk: async () => [], linkChunk: async () => [], autoLink: async () => [] } as any;
const validate = (S: IStorage, id: string, action: 'confirm' | 'refute', kind?: string, evidence = 'checked it', by = 's1'): Promise<any> =>
  (handleValidate as any)(S, id, action, learning, evidence, undefined, { kind, by });
const verdictsOf = async (S: IStorage, id: string): Promise<string[]> => ((await S.getChunk(id)) as any).verdicts ?? [];
const lineOf = async (S: IStorage, id: string): Promise<string | undefined> => (await V()).doubtLine(await S.getChunk(id));
const rowOf = async (S: IStorage, id: string): Promise<string> => { const c = (await S.getChunk(id)) as any; return JSON.stringify({ ...c, embedding: undefined, access_count: undefined }); };

// ---------------------------------------------------------------- A: the pure model
async function partA(): Promise<void> {
  console.error('\n📋 A: the pure model');
  const content = 'The withdrawal needs three steps';
  const chunk = (verdicts: string[], lifecycle = 'active') => ({ content, lifecycle, verdicts });
  await check('R-4: doubtLine is one line of at most 80 characters for any reason', async () => {
    const v = await V();
    for (const n of [0, 60, 200, 5000]) {
      const reason = 'Có thể cũ | rồi\nxem lại '.repeat(Math.ceil(n / 20) + 1).slice(0, n);
      const line = v.doubtLine(chunk([v.formatVerdict({ kind: 'reasoning', action: 'refute', by: 'agent:a|b', at: T0, mark: v.textMark(content), text: reason })]));
      assert(typeof line === 'string' && [...line].length <= 80 && !line.includes('\n') && line.startsWith('in doubt 2026-12-20: '), `R-4: reason of ${n} characters gives one line of at most 80`, JSON.stringify(line));
      const stored = v.parseVerdict(v.formatVerdict({ kind: 'reasoning', action: 'refute', by: 'agent:a|b', at: T0, mark: v.textMark(content), text: reason }));
      assert([...stored.text].length <= 200 && !stored.by.includes('|') && !/\s\s|\n/.test(stored.text), `R-4: reason of ${n} characters is stored collapsed, at most 200, by has no |`, JSON.stringify(stored));
    }
  });
  await check('R-4: doubtLine is undefined without a present doubt', async () => {
    const v = await V();
    const doubt = el('reasoning', 'refute', T0, content);
    assert(v.textMark(content) === mark(content), 'R-4: the mark is the first 8 hex of the sha256 of the content');
    assert(v.doubtLine(chunk([])) === undefined && v.doubtLine({ content, lifecycle: 'active' }) === undefined, 'R-4: no verdicts, no line');
    assert(typeof v.doubtLine(chunk([doubt])) === 'string', 'R-4: a doubt of the present text gives a line');
    assert(v.doubtLine(chunk([doubt], 'refuted')) === undefined, 'R-4: a refuted chunk has no line');
    assert(v.doubtLine(chunk([el('reasoning', 'refute', T0, 'an earlier text')])) === undefined, 'R-4: a doubt about an earlier text has no line');
    assert(v.doubtLine(chunk([doubt, el('owner', 'confirm', T0, content)])) === undefined, 'R-4: a confirm at the same time clears it');
    assert(v.doubtLine(chunk([doubt, el('unstated', 'confirm', '2026-12-21T00:00:00.000Z', content)])) === undefined, 'R-4: a later confirm clears it');
    assert(typeof v.doubtLine(chunk([doubt, el('owner', 'confirm', '2026-12-19T00:00:00.000Z', content)])) === 'string', 'R-4: an earlier confirm does not clear it');
    assert(typeof v.doubtLine(chunk([doubt, el('owner', 'confirm', '2026-12-21T00:00:00.000Z', 'an earlier text')])) === 'string', 'R-4: a later confirm of an earlier text does not clear it');
  });
  await check('R-9: mergeVerdicts is commutative, associative, idempotent and keeps the right answer', async () => {
    const v = await V();
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const kinds = ['reality', 'owner', 'reasoning', 'unstated'];
    const gen = (): string[] => Array.from({ length: rnd(5) }, () => el(kinds[rnd(4)], ['confirm', 'refute'][rnd(2)], `2026-12-2${rnd(3)}T10:00:00.000Z`, rnd(3) === 0 ? 'old text' : content, `t${rnd(3)}`));
    const m = (a: string[], b: string[]): string[] => v.mergeVerdicts(a, b, content);
    const bad: string[] = [];
    for (let i = 0; i < 400; i++) {
      const [a, b, c] = [gen(), gen(), gen()];
      if (JSON.stringify(m(a, b)) !== JSON.stringify(m(b, a))) bad.push(`commutative ${JSON.stringify([a, b])}`);
      if (JSON.stringify(m(m(a, b), c)) !== JSON.stringify(m(a, m(b, c)))) bad.push(`associative ${JSON.stringify([a, b, c])}`);
      const ab = m(a, b);
      if (JSON.stringify(m(ab, ab)) !== JSON.stringify(ab) || JSON.stringify(m(ab, a)) !== JSON.stringify(ab)) bad.push(`idempotent ${JSON.stringify([a, b])}`);
      if (new Set(ab.map(x => x.split('|').slice(0, 2).join('|'))).size !== ab.length || JSON.stringify([...ab].sort()) !== JSON.stringify(ab)) bad.push(`one per kind and action, sorted ${JSON.stringify(ab)}`);
      for (const action of ['confirm', 'refute']) {
        const of = (l: string[]) => l.filter(x => x.startsWith(`owner|${action}|`));
        if ((of(a).length || of(b).length) && of(ab).length !== 1) bad.push(`owner survives ${JSON.stringify([a, b])}`);
      }
    }
    assert(bad.length === 0, 'R-9: 400 generated triples are commutative, associative, idempotent, one per (kind, action), owner kept', bad.slice(0, 3).join(' ; '));
    const present = el('owner', 'confirm', '2026-12-20T09:00:00.000Z', content);
    const earlier = el('owner', 'confirm', '2026-12-20T10:00:00.000Z', 'old text');
    assert(JSON.stringify(m([present], [earlier])) === JSON.stringify([present]) && JSON.stringify(m([earlier], [present])) === JSON.stringify([present]), 'R-9: a present-text answer beats a later earlier-text one');
  });
  await check('E-2: a malformed element is dropped', async () => {
    const v = await V();
    const junk = ['', 'nonsense', 'a|b|c', 'owner|delete|x|2026|aaaaaaaa|t', 'maybe|refute|x|2026-12-20T10:00:00.000Z|aaaaaaaa|t', 'owner|refute|x|not-a-time|aaaaaaaa|t'];
    const good = el('owner', 'refute', T0, content, 'a|b|c');
    assert(junk.every(j => v.parseVerdict(j) === undefined) && v.parseVerdict(good).text === 'a|b|c', 'E-2: parse refuses junk and keeps | inside the evidence', JSON.stringify(junk.map(j => v.parseVerdict(j))));
    assert(JSON.stringify(v.mergeVerdicts(junk, [good], content)) === JSON.stringify([good]), 'E-2: merge drops junk');
    assert(v.doubtLine(chunk(junk)) === undefined && v.verdictViews(chunk([...junk, good])).length === 1, 'E-2: doubtLine and verdictViews never throw on junk');
  });
}

// ---------------------------------------------------------------- B: handler, evolve, store, promote, dashboard
async function partB(): Promise<void> {
  console.error('\n📋 B: the handler');
  await withStorage('b1', async (S) => {
    await mk(S, 'n1', { confidence: 0.95, validation_count: 5, lifecycle: 'validated' });
    await mk(S, 'bead', { category: 'issue', issue_ref: 'kg-b1', issue_status: 'open', issue_priority: 'p2', blocked_by: [] });
    await check('R-1: the refusals', async () => {
      const cases: Array<[string, () => Promise<unknown>]> = [
        ['refute without a kind (E-3: an old client)', () => validate(S, 'n1', 'refute', undefined, 'wrong')],
        ['refute with an unknown kind', () => validate(S, 'n1', 'refute', 'gut', 'wrong')],
        ['refute with empty evidence', () => validate(S, 'n1', 'refute', 'reality', '   ')],
        ['refute with no evidence', () => (handleValidate as any)(S, 'n1', 'refute', learning, undefined, undefined, { kind: 'owner', by: 's1' })],
        ['confirm with reasoning', () => validate(S, 'n1', 'confirm', 'reasoning')],
        ['confirm with an unknown kind', () => validate(S, 'n1', 'confirm', 'gut')],
        ['confirm with a kind and empty evidence', () => validate(S, 'n1', 'confirm', 'owner', '')],
        ['refute of a bead', () => validate(S, 'bead', 'refute', 'reality')],
      ];
      const before = [await rowOf(S, 'n1'), await rowOf(S, 'bead')];
      for (const [name, run] of cases) {
        let msg = '';
        try { await run(); } catch (e) { msg = (e as Error).message; }
        const code = msg ? classifyError(new Error(msg)).code : '';
        const names = name.startsWith('refute without') || name.startsWith('refute with an unknown') ? ['reality', 'owner', 'reasoning'].every(k => msg.includes(k)) : true;
        const tools = name === 'refute of a bead' ? /issue_update/.test(msg) && /issue_close/.test(msg) : true;
        assert(code === 'validation' && names && tools, `R-1: ${name} is refused as validation with its message`, `${code}: ${msg || 'accepted'}`);
      }
      assert(JSON.stringify([await rowOf(S, 'n1'), await rowOf(S, 'bead')]) === JSON.stringify(before), 'R-1: no refusal writes anything');
    });
  });

  await withStorage('b2', async (S) => {
    const retriever = new Retriever(S, embedder, { confidenceSearchWeight: learning.confidenceSearchWeight, decayRates: learning.decayRates });
    const found = async (id: string): Promise<any> => (await retriever.search('ed', { limit: 50 })).chunks.find(c => c.id === id);
    const keywordOnly = new Retriever(S, { embed: async () => { throw new Error('down'); } } as any);
    const foundByWord = async (id: string): Promise<boolean> => (await keywordOnly.search('withdrawal', { limit: 50 })).chunks.some(c => c.id === id);
    for (const kind of ['reality', 'owner']) {
      const id = `hide-${kind}`;
      await check(`R-2: one refute with ${kind} hides`, async () => {
        await mk(S, id, { content: `withdrawal note ${id}`, confidence: 0.95, validation_count: 5, lifecycle: 'validated' });
        assert(!!(await found(id)) && await foundByWord(id), `R-7: guard: before the ${kind} refute both searches find the note`);
        const r = await validate(S, id, 'refute', kind, 'the code shows two steps');
        assert(!(await found(id)), `R-7: guard: after a ${kind} refute the vector search does not return it`);
        assert(!(await foundByWord(id)), `R-7: guard: after a ${kind} refute the keyword-only search does not return it`);
        const c = (await S.getChunk(id))!;
        assert(r.lifecycle === 'refuted' && c.lifecycle === 'refuted' && c.confidence === 0.05 && c.refutation_count === 1 && !!c.last_validated_at, `R-2: one ${kind} refute gives refuted at 0.05`, JSON.stringify([r, c.lifecycle, c.confidence]));
        assert((await verdictsOf(S, id)).some(x => x.startsWith(`${kind}|refute|agent:s1|`) && x.endsWith('the code shows two steps')), `R-2: the ${kind} evidence is kept`, JSON.stringify(await verdictsOf(S, id)));
        await validate(S, id, 'refute', kind, 'second look');
        assert((await S.getChunk(id))!.lifecycle === 'refuted' && (await verdictsOf(S, id)).length === 1 && (await verdictsOf(S, id))[0].endsWith('second look'), `E-5: a second ${kind} refute keeps it refuted and replaces the evidence`, JSON.stringify(await verdictsOf(S, id)));
      });
    }
    await check('R-3: a reasoning refute only doubts', async () => {
      await mk(S, 'doubt', { confidence: 0.7, validation_count: 2, refutation_count: 1, last_validated_at: '2026-12-01T00:00:00.000Z' });
      const scoreBefore = (await found('doubt')).score;
      const before = (await S.getChunk('doubt'))!;
      const r = await validate(S, 'doubt', 'refute', 'reasoning', 'the odds rule may be older than the new provider '.repeat(10));
      const after = (await S.getChunk('doubt'))!;
      assert(r.action === 'doubted' && /owner/.test(r.next_step ?? '') && r.confidence === 0.7, 'R-3: the result is doubted with a next_step naming the owner', JSON.stringify(r));
      assert(after.lifecycle === before.lifecycle && after.confidence === before.confidence && after.validation_count === 2 && after.refutation_count === 1 && after.last_validated_at === before.last_validated_at, 'R-3: lifecycle, confidence, counts and last_validated_at stay', JSON.stringify(after));
      assert((await found('doubt')).score === scoreBefore, 'R-3: the query score stays', `${(await found('doubt')).score} vs ${scoreBefore}`);
      await validate(S, 'doubt', 'refute', 'reasoning', 'second doubt');
      const kept = await verdictsOf(S, 'doubt');
      assert(kept.length === 1 && kept[0].endsWith('|second doubt'), 'R-3: a second doubt replaces the first', JSON.stringify(kept));
      await validate(S, 'doubt', 'refute', 'reasoning', 'x'.repeat(5000));
      assert([...(await verdictsOf(S, 'doubt'))[0].split('|')[5]].length === 200, 'R-3: the stored reason is cut to 200 characters');
    });
    for (const kind of ['reality', 'owner', undefined]) {
      await check(`R-6: confirm with ${kind ?? 'no kind'} clears the doubt`, async () => {
        const id = `clear-${kind ?? 'none'}`;
        await mk(S, id);
        await validate(S, id, 'refute', 'reasoning', 'maybe old');
        assert(!!(await lineOf(S, id)), `R-6: ${id} carries a line after the doubt`);
        await validate(S, id, 'confirm', kind, kind ? 'the owner says it holds' : '');
        assert((await lineOf(S, id)) === undefined && (await verdictsOf(S, id)).some(x => x.startsWith(`${kind ?? 'unstated'}|confirm|`)), `R-6: a confirm with ${kind ?? 'no kind'} clears it and is kept`, JSON.stringify(await verdictsOf(S, id)));
      });
    }
    await check('R-6: evolve and the doubt', async () => {
      await mk(S, 'ev1'); await validate(S, 'ev1', 'refute', 'reasoning', 'maybe old');
      await handleEvolve(S, embedder, linker, 'ev1', 'Text of ev1', { summary: 'A new summary' } as any, 'relabel');
      assert(!!(await lineOf(S, 'ev1')), 'R-6: the same content with a new summary keeps the line', JSON.stringify(await verdictsOf(S, 'ev1')));
      await handleEvolve(S, embedder, linker, 'ev1', 'A corrected text', undefined, 'corrected');
      assert((await lineOf(S, 'ev1')) === undefined && (await verdictsOf(S, 'ev1')).length === 1, 'R-6: a different content ends the line and keeps the evidence', JSON.stringify(await verdictsOf(S, 'ev1')));
    });
    for (const n of [0, 3, 10]) {
      await check(`R-7: confirm revives after ${n} earlier confirms`, async () => {
        for (const kind of ['reality', 'owner']) {
          const id = `rev-${kind}-${n}`;
          await mk(S, id, { validation_count: n, confidence: 0.95, verdicts: [] });
          await validate(S, id, 'refute', 'reasoning', 'maybe old');
          await validate(S, id, 'refute', kind, 'looked wrong');
          await validate(S, id, 'confirm', kind, 'it holds');
          const c = (await S.getChunk(id))!;
          assert(c.lifecycle === 'hypothesis' && c.confidence >= 0.3 && !!(await found(id)) && (await lineOf(S, id)) === undefined, `R-7: ${kind} confirm after ${n} confirms: hypothesis, at least 0.3, found, no old line`, `${c.lifecycle} ${c.confidence} ${await lineOf(S, id)}`);
        }
      });
      await check(`R-7: guard: a confirm without a kind keeps the old numbers (${n})`, async () => {
        const id = `old-${n}`;
        await mk(S, id, { validation_count: n, confidence: 0.05, lifecycle: 'refuted' });
        await validate(S, id, 'confirm', undefined, 'held');
        const c = (await S.getChunk(id))!;
        const expected = computeConfirmation(0.05, n, learning.confirmationBoost);
        assert(c.confidence === expected && c.lifecycle === (expected >= 0.2 ? 'hypothesis' : 'refuted'), `R-7: guard: confirm without a kind after ${n} confirms is the old arithmetic`, `${c.lifecycle} ${c.confidence} expected ${expected}`);
      });
    }
    await check('E-1: a confirm on a slow clock still clears a received doubt', async () => {
      const ahead = new Date(Date.now() + 3_600_000).toISOString();
      await mk(S, 'skew', { verdicts: [el('reasoning', 'refute', ahead, 'Text of skew')] });
      await validate(S, 'skew', 'confirm', 'owner', 'still right');
      const kept = await verdictsOf(S, 'skew');
      const confirm = kept.find(x => x.startsWith('owner|confirm|'));
      assert(!!confirm && confirm.split('|')[3] > ahead && (await lineOf(S, 'skew')) === undefined, 'E-1: the confirm is stamped after the latest at and clears the doubt', JSON.stringify(kept));
    });
    await check('R-11: evolve brings a refuted note back', async () => {
      await mk(S, 'fix', { content: 'The limit is 100' });
      await validate(S, 'fix', 'refute', 'reality', 'the config says 500');
      await handleEvolve(S, embedder, linker, 'fix', 'The limit is 100', { summary: 'same' } as any, 'relabel');
      assert((await S.getChunk('fix'))!.lifecycle === 'refuted', 'R-11: the same content stays refuted');
      await handleEvolve(S, embedder, linker, 'fix', 'The limit is 500', undefined, 'corrected');
      const c = (await S.getChunk('fix'))!;
      assert(c.lifecycle === 'active' && c.confidence === 0.5 && !!(await found('fix')), 'R-11: a different content makes it active at 0.5 and searchable', `${c.lifecycle} ${c.confidence}`);
    });
    await check('R-11: promote refuses a refuted chunk', async () => {
      await mk(S, 'prom', { lifecycle: 'refuted', confidence: 0.8 });
      let msg = '';
      try { await handlePromote(S, 'prom', 'because'); } catch (e) { msg = (e as Error).message; }
      assert(/refuted/i.test(msg) && (await S.getChunk('prom'))!.lifecycle === 'refuted', 'R-11: a refuted chunk at 0.8 is not promoted', msg || 'promoted');
    });
  });

  await withStorage('b3', async (S) => {
    await check('R-11: storing a near-duplicate of a refuted note names the way back', async () => {
      await mk(S, 'dup', { embedding: Q, lifecycle: 'refuted', confidence: 0.05 });
      await mk(S, 'dupop', { embedding: vec(5), lifecycle: 'refuted', confidence: 0.05, layer: 'operational', category: 'insight' });
      const count = async (): Promise<number> => (await S.listChunks({}, 1000)).length;
      const n = await count();
      const meta = { summary: 's', keywords: ['ed'], domain: 'ed', category: 'fact', importance: 'medium' } as any;
      const a = await handleStore(S, embedder, linker, 'the same text again', meta) as any;
      assert(a.duplicate_of === 'dup' && /refuted/.test(a.action_hint ?? '') && /knowledge_evolve/.test(a.action_hint ?? ''), 'R-11: knowledge_store says it was refuted and that knowledge_evolve brings it back', JSON.stringify(a.action_hint));
      const b = await handleLifeStore(S, { embed: async () => vec(5) } as any, linker, loadConfig(), 'a learning again', { ...meta, category: 'insight', tags: ['life:gotcha'] }) as any;
      assert(b.duplicate_of === 'dupop' && /refuted/.test(b.action_hint ?? '') && /knowledge_evolve/.test(b.action_hint ?? ''), 'R-11: life_store says the same', JSON.stringify(b.action_hint ?? b));
      assert((await count()) === n, 'R-11: guard: nothing is created');
    });
  });

  await check('R-8: a knowledge.json that still names refutationPenalty loads', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-doubt-home-')));
    try {
      mkdirSync(join(home, '.knowledge-graph'));
      writeFileSync(join(home, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ learning: { refutationPenalty: 0.15, confirmationBoost: 0.3 } }));
      // A child process: src/config.ts reads HOME when it is loaded.
      const script = join(home, 'load.ts');
      writeFileSync(script, `import { loadConfig } from ${JSON.stringify(join(ROOT, 'src', 'config.js'))};\nconsole.log(JSON.stringify(loadConfig().learning));\n`);
      const r = spawnSync(process.execPath, ['--import', 'tsx', script], { cwd: ROOT, encoding: 'utf-8', env: { ...process.env, HOME: home } });
      const l = r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').pop()!) : {};
      assert(r.status === 0 && l.confirmationBoost === 0.3 && !('refutationPenalty' in l), 'R-8: the file loads, the boost is 0.3 and refutationPenalty is dropped', r.status === 0 ? JSON.stringify(l) : r.stderr.slice(-300));
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  await check('R-8: the unused names are gone', () => {
    const files = (readdirSync(join(ROOT, 'src'), { recursive: true, withFileTypes: true }) as import('fs').Dirent[])
      .filter(d => d.isFile()).map(d => join(d.parentPath, d.name));
    const hits = [...files, join(ROOT, 'README.md'), join(ROOT, 'docs', 'architecture.md')]
      .filter(f => /computeRefutation|refutationPenalty/.test(readFileSync(f, 'utf-8'))).map(f => f.slice(ROOT.length + 1));
    assert(hits.length === 0, 'R-8: computeRefutation and refutationPenalty appear nowhere in src/, README.md and docs/architecture.md', hits.join(' '));
  });

  await check('R-16: the dashboard trigger', async () => {
    const repo = makeRepo('kg-doubt-dash-');
    mkdirSync(join(repo.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(repo.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'ed-dash', project_name: 'ed-dash' }));
    const d = await startTempDaemon(repo.root);
    try {
      const meta = (summary: string) => ({ summary, keywords: ['ed', 'x'], domain: 'ed', category: 'fact', importance: 'medium' });
      const a = await d.rpc('knowledge_store', { content: 'a dashboard note', metadata: meta('dash') }) as any;
      const l = await d.rpc('life_store', { content: 'a learning note', metadata: { ...meta('learn'), category: 'insight', tags: ['life:gotcha'] } }) as any;
      const chunkDir = join(repo.root, '.knowledge-graph', 'sync', 'chunks');
      const file = join(chunkDir, `${a.id}.json`);
      const until = async (cond: () => boolean): Promise<boolean> => { const end = Date.now() + 20_000; while (Date.now() < end && !cond()) await new Promise(r => setTimeout(r, 100)); return cond(); };
      assert(await until(() => existsSync(file)), 'R-16: guard: the note has a sync file');
      const trigger = async (body: unknown): Promise<any> => (await fetch(`${d.url}/api/trigger/validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      const before = readFileSync(file, 'utf-8');
      const refused = await trigger({ id: a.id, action: 'refute', evidence: 'wrong' });
      assert(/evidence_kind/.test(refused.error ?? '') && readFileSync(file, 'utf-8') === before, 'R-16: a refute without a kind answers with the refusal and writes nothing', JSON.stringify(refused));
      let msg = '';
      try { await d.rpc('knowledge_validate', { id: a.id, action: 'refute', evidence: 'wrong' }); } catch (e) { msg = (e as Error).message; }
      assert(/evidence_kind/.test(msg) && readFileSync(file, 'utf-8') === before, 'R-1: the tool call is refused too and the sync file stays byte-identical', msg || 'accepted');
      await trigger({ id: a.id, action: 'refute', evidence: 'the dashboard says so', evidence_kind: 'reality' });
      assert(await until(() => readFileSync(file, 'utf-8').includes('reality|refute|dashboard|')), 'R-16: a refute with a kind stores by `dashboard` and the sync file holds it', readFileSync(file, 'utf-8'));
      await d.rpc('knowledge_validate', { id: l.id, action: 'refute', evidence: 'no', evidence_kind: 'owner' });
      await d.stop();
      const S = await createStorage('kuzu', join(repo.root, '.knowledge-graph', 'data', 'knowledge'));
      try {
        const kept = ((await S.getChunk(l.id)) as any).verdicts ?? [];
        assert(kept.some((x: string) => x.startsWith('owner|refute|agent:pr-daemon-test-session|')) && !existsSync(join(chunkDir, `${l.id}.json`)), 'E-4: a learning keeps its verdict here, by the session, and writes no sync file', JSON.stringify(kept));
      } finally { await S.close(); }
    } finally { await d.stop(); repo.cleanup(); }
  });
}

// ---------------------------------------------------------------- C: storage
async function partC(): Promise<void> {
  console.error('\n📋 C: storage');
  const list = [el('owner', 'confirm', T0, 'x', 'a|b'), el('reasoning', 'refute', T0, 'x', 'Tiếng Việt')];
  const other = [el('reality', 'refute', T0, 'x')];
  for (const backend of ['kuzu', 'surreal'] as const) {
    await check(`R-13: ${backend} round trip`, async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), `kg-doubt-c-${backend}-`)));
      const tmpWas = process.env.TMPDIR;
      process.env.TMPDIR = dir; // the embedded SurrealDB engine keeps a `surrealdb` folder in TMPDIR: one that goes away with this case
      const S = await createStorage(backend, join(dir, 'db', 'knowledge'));
      try {
        await mk(S, 'c1', { embedding: Q, verdicts: list });
        await mk(S, 'c2', { embedding: vec(2, 0.5) });
        const same = async (want: string[], what: string): Promise<void> => {
          const got = (await S.getChunk('c1')) as any;
          const listed = (await S.listChunks({}, 10)).find(c => c.id === 'c1') as any;
          const hit = (await S.vectorSearch((await S.getChunk('c1'))!.embedding, 5)).find(h => h.chunk.id === 'c1')?.chunk as any;
          const raw = (await S.vectorSearchUnfiltered((await S.getChunk('c1'))!.embedding, 5)).find(h => h.chunk.id === 'c1')?.chunk as any;
          const all = [got, listed, hit, raw].map(c => JSON.stringify(c?.verdicts));
          assert(all.every(x => x === JSON.stringify(want)), `R-13: ${backend} ${what}: get, list and both vector searches read the list`, all.join(' '));
        };
        await same(list, 'after create');
        await S.updateChunk('c1', { verdicts: other } as any);
        await same(other, 'after an update without an embedding');
        await S.updateChunk('c1', { embedding: vec(3, 0.8), verdicts: list } as any);
        await same(list, 'after an update with a new embedding');
        await S.updateChunk('c1', { embedding: vec(4, 0.8), summary: 'again' } as any);
        await same(list, 'after a new embedding that does not name it');
        assert(JSON.stringify(((await S.getChunk('c2')) as any).verdicts) === '[]', `R-13: ${backend} a chunk without verdicts reads an empty list`);
      } finally {
        await S.close();
        if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
  await check('R-13: a Kuzu database made before this change opens', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-doubt-c-old-')));
    const path = join(dir, 'db', 'knowledge');
    try {
      const S = await createStorage('kuzu', path);
      await mk(S, 'o1');
      await (S as any).run('ALTER TABLE Chunk DROP verdicts');
      await S.close();
      const again = await createStorage('kuzu', path);
      try {
        assert(JSON.stringify(((await again.getChunk('o1')) as any).verdicts) === '[]', 'R-13: the old database reads an empty list');
        await again.updateChunk('o1', { verdicts: other } as any);
        assert(JSON.stringify(((await again.getChunk('o1')) as any).verdicts) === JSON.stringify(other), 'R-13: and takes a write');
      } finally { await again.close(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

// ---------------------------------------------------------------- D: tool results
const DOUBT = 'the odds rule may be older than the new provider';
const LINE = 'in doubt 2026-12-20: the odds rule may be older than the new provider';
const doubted = (content: string): string[] => [el('reasoning', 'refute', T0, content, DOUBT)];
const lineCount = (x: unknown): number => JSON.stringify(x).split('in doubt ').length - 1;

/** The data of part D: bead b1, linked decision d and governing rule g; `withDoubt` puts the doubt on d and g. */
async function seedD(S: IStorage, withDoubt: boolean): Promise<void> {
  const v = (id: string) => (withDoubt ? { verdicts: doubted(`Text of ${id}`) } : {});
  await mk(S, 'b1', { category: 'issue', issue_ref: 'kg-b1', issue_status: 'open', issue_priority: 'p2', blocked_by: [], summary: 'Bead one', content: 'Bead one' });
  await mk(S, 'd', { embedding: Q, summary: 'The odds rule', ...v('d') });
  await mk(S, 'g', { category: 'rule', embedding: vec(7, 0.01), ...v('g') });
  await S.createRelation('d', 'b1', 'RELATES_TO', { auto_created: 'false' });
  await S.createRelation('g', 'd', 'GOVERNED_BY', { auto_created: 'false' });
}
async function surfaces(S: IStorage): Promise<Record<string, unknown>> {
  const retriever = (e: any) => new Retriever(S, e);
  const vector = await retriever(embedder).search('odds', { limit: 1 });
  const keyword = await retriever({ embed: async () => { throw new Error('down'); } }).search('odds', { limit: 1 });
  const resume = await handleStateCheckpoint(S, 'sess', 'proj');
  const resumed = await handleStateResume(S, 'proj');
  return {
    'knowledge_query vector': vector.chunks,
    'knowledge_query governing_rules': vector.governing_rules,
    'knowledge_query keyword-only': keyword.chunks,
    'knowledge_list': (await handleList(S, { category: 'decision' })).chunks,
    'issue_show linked': (await handleIssueShow(S, { issue_ref: 'kg-b1' })).linked,
    'issue_briefs linked': (await handleIssueBriefs(S, { issue_refs: ['kg-b1'] })).beads[0].linked,
    'state_checkpoint json': resume.recent_decisions,
    'state_resume json': resumed.recent_decisions,
    'state_resume markdown': resumed.markdown,
  };
}
async function partD(): Promise<void> {
  console.error('\n📋 D: tool results and lists');
  await withStorage('d1', async (S) => {
    await seedD(S, true);
    let got: Record<string, unknown> = {};
    await check('R-5: the surfaces answer', async () => { got = await surfaces(S); });
    for (const [name, value] of Object.entries(got)) {
      assert(lineCount(value) === 1 && JSON.stringify(value).includes(LINE), `R-5: ${name} shows exactly one doubt line`, JSON.stringify(value).slice(0, 300));
    }
    await check('R-8: issue_related returns the kept evidence', async () => {
      await S.updateChunk('d', { verdicts: [...doubted('Text of d'), el('owner', 'confirm', '2026-12-19T10:00:00.000Z', 'earlier', 'the owner said yes')] } as any);
      const r = await handleIssueRelatedBase(S, embedder, { chunk_id: 'd', meaning_floor: 0.55 });
      const ev = (r.chunk_subject as any)?.evidence ?? [];
      const own = ev.find((e: any) => e.kind === 'owner');
      const rea = ev.find((e: any) => e.kind === 'reasoning');
      assert(ev.length === 2 && own?.action === 'confirm' && own.by === 'agent:s0' && own.at === '2026-12-19T10:00:00.000Z' && own.text === 'the owner said yes' && own.about === 'earlier text' && rea?.action === 'refute' && rea.about === 'present text' && rea.text === DOUBT,
        'R-8: every kept verdict with kind, action, by, at, text and about', JSON.stringify(ev));
      const g = await handleIssueRelatedBase(S, embedder, { chunk_id: 'g', meaning_floor: 0.55 });
      await S.updateChunk('g', { verdicts: [] } as any);
      const bare = await handleIssueRelatedBase(S, embedder, { chunk_id: 'g', meaning_floor: 0.55 });
      assert((g.chunk_subject as any).evidence?.length === 1 && !('evidence' in (bare.chunk_subject as any)), 'R-8: the field is absent when there is no evidence', JSON.stringify(bare.chunk_subject));
    });
  });
  await withStorage('d2', async (S) => {
    await seedD(S, false);
    await check('R-5: guard: without a doubt no result has a doubt key', async () => {
      const got = await surfaces(S);
      for (const [name, value] of Object.entries(got)) assert(!/"doubt"|in doubt /.test(JSON.stringify(value)), `R-5: guard: ${name} has no doubt key or line`, JSON.stringify(value).slice(0, 300));
    });
    await check('E-6: a doubt on a superseded or archived chunk shows nowhere in search', async () => {
      await mk(S, 'old', { verdicts: doubted('Text of old'), embedding: Q });
      await mk(S, 'arc', { verdicts: doubted('Text of arc'), embedding: Q, tags: ['archived'] });
      await S.createRelation('d', 'old', 'SUPERSEDES', { reason: 'newer' });
      const r = await new Retriever(S, embedder).search('odds', { limit: 50 });
      assert(!r.chunks.some(c => c.id === 'old' || c.id === 'arc') && lineCount(r) === 0, 'E-6: guard: neither is returned', JSON.stringify(r.chunks.map(c => c.id)));
      const v = await V();
      assert(typeof v.doubtLine(await S.getChunk('old')) === 'string', 'E-6: the doubt is stored on it');
    });
  });
  await withStorage('d3', async (S) => {
    await check('R-2: the lists that drop refuted notes', async () => {
      await mk(S, 'b1', { category: 'issue', issue_ref: 'kg-b1', issue_status: 'open', issue_priority: 'p2', blocked_by: [], content: 'Bead one' });
      for (let i = 0; i < 12; i++) await mk(S, `ok${i}`, { created_at: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00Z` });
      await mk(S, 'no', { created_at: '2026-12-22T10:00:00Z', embedding: Q });
      const limit = (await handleStateCheckpoint(S, 's', 'p')).recent_decisions.length;
      await validate(S, 'no', 'refute', 'reality', 'gone');
      const cp = await handleStateCheckpoint(S, 's', 'p');
      const rs = await handleStateResume(S, 'p');
      assert(!cp.recent_decisions.some(x => x.id === 'no') && cp.recent_decisions.length === limit && cp.recent_decisions[0].id === 'ok11', 'R-2: recent_decisions drops it and still returns the newest ones up to the limit', `${cp.recent_decisions.length}/${limit} ${cp.recent_decisions.map(x => x.id)}`);
      assert(!rs.recent_decisions.some(x => x.id === 'no') && rs.recent_decisions[0]?.id === 'ok11', 'R-2: state_resume drops it too', JSON.stringify(rs.recent_decisions.map(x => x.id)));
      const orphans = await handleIssueOrphans(S, { limit: 50 });
      assert(orphans.some(o => o.id === 'ok1') && !orphans.some(o => o.id === 'no'), 'R-2: issue_orphans drops it', JSON.stringify(orphans.map(o => o.id)));
      await mk(S, 'near', { embedding: vec(8, 0.62) });
      await mk(S, 'nearno', { embedding: vec(9, 0.62) });
      await validate(S, 'nearno', 'refute', 'owner', 'gone');
      const created = await handleIssueCreate(S, embedder, new Linker(S, embedder), { title: 'A new bead', description: 'text' } as any) as any; // the real linker: it makes edges too
      const ids = [...(created.auto_linked_chunks ?? []), ...(created.candidate_orphans ?? [])].map((c: any) => c.id);
      assert(ids.includes('near') && !ids.includes('no') && !ids.includes('nearno'), 'R-2: the back-scan of issue_create names neither the auto-band nor the border refuted chunk', JSON.stringify(created));
      const bead = (await S.listChunks({ category: 'issue' }, 10)).find(c => c.issue_ref === created.issue_ref)!;
      assert(!(await S.getRelatedChunks(bead.id, 1)).some(c => c.id === 'no'), 'R-2: and makes no edge to it', JSON.stringify(created.auto_links));
      await handleEvolve(S, embedder, linker, 'ok11', 'A corrected decision', undefined, 'corrected');
      const after = (await handleStateCheckpoint(S, 's', 'p')).recent_decisions;
      assert(after.length === limit && !/ARCHIVED/.test(JSON.stringify(after)), 'R-2: the archived old text of an evolved decision is not a recent decision', JSON.stringify(after.slice(0, 2)));
      const listed = (await handleList(S, { category: 'decision' })).chunks.find(c => c.id === 'no');
      assert(listed?.lifecycle === 'refuted', 'R-2: knowledge_list still shows it with its lifecycle');
    });
  });
}

// ---------------------------------------------------------------- E: words
function partE(): Promise<void> {
  console.error('\n📋 E: the words');
  return check('R-14: the words', () => {
    const read = (p: string): string => readFileSync(join(ROOT, p), 'utf-8');
    const life = read('skills/kg-lifecycle/SKILL.md');
    assert(['`reality`', '`owner`', '`reasoning`'].every(k => life.includes(k)) && /supersede|evolve/i.test(life) && /ask the owner/i.test(life) && /doubt/i.test(life), 'R-14: the lifecycle skill is written around the three kinds');
    const explore = read('skills/kg-exploring/SKILL.md');
    const section = explore.slice(explore.indexOf('## When results disagree'), explore.indexOf('## Filter Tips'));
    assert(/evidence_kind/.test(section) && /evidence first|check the code|look for evidence/i.test(section) && !/refute[^\n]*on the wrong one/.test(section), 'R-14: the exploring skill says evidence first', section);
    for (const f of readdirSync(join(ROOT, 'skills')).map(n => `skills/${n}/SKILL.md`).filter(p => existsSync(join(ROOT, p)))) {
      for (const line of read(f).split('\n')) {
        if (/knowledge_validate/.test(line) && /refute/.test(line) && /\{|action:/.test(line)) assert(line.includes('evidence_kind'), `R-14: the refute example in ${f} carries evidence_kind`, line);
      }
    }
    const rule = read('rules/knowledge-graph.md');
    const row = rule.split('\n').find(l => l.startsWith('|') && /looks wrong or outdated/.test(l));
    assert(!!row && [...row].length <= 120 && [...rule].length <= 3000, 'R-14: the rule row is at most 120 characters and the rule at most 3,000', `${row?.length} ${rule.length}`);
    const cli = read('src/cli.ts');
    const condensed = cli.slice(cli.indexOf('## Lifecycle Rules (from kg-lifecycle)'), cli.indexOf('## Lifecycle Rules (from kg-lifecycle)') + 900);
    assert(condensed.includes('evidence_kind') && condensed.includes('reasoning') && /doubt/.test(condensed), 'R-14: the condensed text of kg setup says the kinds and the doubt', condensed);
  });
}

// ---------------------------------------------------------------- F: hook and terminal texts
/** Recorded from the old code (3865837) with the data of seedF without a doubt; see partF. */
const OLD: Record<string, string> = {
  "edit hook": "    decision d1000000: The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\n    rule f1000000: A retry limit of five applies\n  e1000000 fact: Odds come from the provider (0.80)",
  "kg issue show": "d1000000 decision The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\nf1000000 rule A retry limit of five applies",
  "kg query": "  N  [ed] (decision) The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\n         Text of d1000000-0000-4000-8000-000000000000\n  N  [ed] (fact) Odds come from the provider\n         Text of e1000000-0000-4000-8000-000000000000\n  N  [ed] (rule) A retry limit of five applies\n         Text of f1000000-0000-4000-8000-000000000000",
  "prompt hook": "Hits: d1000000 The withdrawal needs three steps because the gateway rejects a single step flow above five hundred \u2026",
  "session start": "Decisions: [ed] The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in ever\u2026",
};

function cli(root: string, args: string[], input: string | null, env: Record<string, string>): Promise<{ out: string; err: string }> {
  return new Promise(done => {
    const c = spawn(process.execPath, [CLI, ...args], { cwd: root, env: { ...process.env, ...env } });
    let out = ''; let err = '';
    c.stdout.on('data', x => { out += x; });
    c.stderr.on('data', x => { err += x; });
    c.on('close', () => done({ out, err }));
    endInput(c, input ?? '');
  });
}
const context = (out: string): string => { const l = out.trim().split('\n').filter(x => x.startsWith('{')).pop(); return l ? JSON.parse(l).hookSpecificOutput?.additionalContext ?? '' : ''; };

async function seedF(withDoubt: boolean): Promise<{ texts: Record<string, string>; close: string }> {
  const repo = makeRepo(`kg-doubt-f-`);
  const kgDir = join(repo.root, '.knowledge-graph');
  const home = join(repo.root, '..', 'home');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(repo.root, 'lib'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'ed-f', project_name: 'ed-f' }));
  writeFileSync(join(repo.root, '.gitignore'), '.knowledge-graph/\n');
  writeFileSync(join(repo.root, 'lib', 'a.dart'), 'a\n');
  commitAll(repo.root, 'feat: a\n\nRefs: kg-b1');
  const S = await createStorage('kuzu', join(kgDir, 'data', 'knowledge'));
  const v = (id: string) => (withDoubt ? { verdicts: doubted(`Text of ${id}`) } : {});
  await mk(S, 'b1000000-0000-4000-8000-000000000000', { category: 'issue', issue_ref: 'kg-b1', issue_status: 'open', issue_priority: 'p2', blocked_by: [], summary: 'Bead one', content: 'Bead one\n\nText' });
  // 130 characters, so a doubt line appended before a summary's own cut would be cut away
  const long = 'The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship';
  const d = 'd1000000-0000-4000-8000-000000000000';
  await mk(S, d, { summary: long, embedding: vec(0), ...v(d) });
  const h = 'e1000000-0000-4000-8000-000000000000';
  await mk(S, h, { category: 'fact', summary: 'Odds come from the provider', embedding: vec(11, 0.8), ...v(h) });
  const r = 'f1000000-0000-4000-8000-000000000000';
  await mk(S, r, { category: 'rule', summary: 'A retry limit of five applies', embedding: vec(12, 0.01), created_at: '2026-12-09T10:00:00Z', ...v(r) });
  for (const id of [d, r]) await S.createRelation(id, 'b1000000-0000-4000-8000-000000000000', 'RELATES_TO', { auto_created: 'false' });
  for (const id of ['b1000000-0000-4000-8000-000000000000', d, h, r]) await exportChunkToFile((await S.getChunk(id))!, join(kgDir, 'sync'));
  await S.close();
  const control: FakeOllamaControl = { vectorFor: (t) => (/^lib\/|odds|withdraw/.test(t) ? vec(0) : undefined) };
  let daemon: TempDaemon | undefined;
  try {
    daemon = await startTempDaemon(repo.root, control);
    const env = { HOME: home, CLAUDE_PROJECT_DIR: repo.root, KG_SESSIONS_DIR: join(repo.root, '..', 'sessions'), TMPDIR: join(repo.root, '..', 'hooktmp'), KG_PUSH_NO_DEADLINE: '1', CLAUDE_CODE_SESSION_ID: 'sess-f' };
    mkdirSync(env.TMPDIR, { recursive: true });
    const edit = await cli(repo.root, ['goal', 'pre-edit'], JSON.stringify({ session_id: 'sess-f', tool_name: 'Edit', tool_input: { file_path: join(repo.root, 'lib', 'a.dart') } }), env);
    const show = await cli(repo.root, ['issue', 'show', 'kg-b1'], null, env);
    const query = await cli(repo.root, ['query', 'withdraw', 'odds'], null, env);
    const prompt = await cli(repo.root, ['context'], JSON.stringify({ session_id: 'sess-f', prompt: 'how does the withdrawal and the odds flow work in this app' }), env);
    const prime = await cli(repo.root, ['prime'], JSON.stringify({ session_id: 'sess-f', source: 'startup', transcript_path: '/x/sess-f.jsonl', cwd: repo.root }), env);
    const closed = await daemon.rpc('issue_close', { issue_ref: 'kg-b1', reason: 'done', no_packet_reason: 'test' }) as any;
    const pick = (s: string, re: RegExp): string => s.split('\n').filter(l => re.test(l)).join('\n');
    const noted = /d1000000|e1000000|f1000000|withdrawal|Odds come|retry limit/i;
    return {
      texts: {
        'edit hook': pick(context(edit.out), noted),
        'kg issue show': pick(show.out, noted).split('\n').sort().join('\n'), // issue_show lists neighbours in no fixed order
        'kg query': pick(query.out.replace(/\x1b\[\d+m/g, '').replace(/\b\d\.\d{3}\b/g, 'N'), noted),
        'prompt hook': pick(context(prompt.out), noted),
        'session start': pick(context(prime.out), noted),
      },
      close: String(closed.next_step ?? ''),
    };
  } finally {
    if (daemon) await daemon.stop();
    repo.cleanup();
    rmSync(home, { recursive: true, force: true });
  }
}
async function partF(): Promise<void> {
  console.error('\n📋 F: hook and terminal texts');
  await check('R-5: guard: the texts without a doubt', async () => {
    const plain = await seedF(false);
    if (process.env.KG_RECORD === '1') console.log(JSON.stringify(plain, null, 2));
    for (const [name, text] of Object.entries(plain.texts)) assert(text !== '' && text === OLD[name], `R-5: guard: ${name} without a doubt is byte-identical to the old code's`, `${JSON.stringify(text)} vs ${JSON.stringify(OLD[name])}`);
    assert(!/in doubt/.test(plain.close) && /confirm/.test(plain.close), 'R-5: guard: the close confirm list has no doubt line', plain.close);
  });
  await check('R-5: the texts with a doubt', async () => {
    const got = await seedF(true);
    for (const name of Object.keys(OLD)) {
      const text = got.texts[name] ?? '';
      // one doubt line for each line of the old text that names a doubted note (the content lines of kg query carry none)
      const n = OLD[name].split('\n').filter(l => !/^\s+Text of /.test(l)).length;
      const lines = text.split('\n').filter(l => l.includes(' | in doubt 2026-12-20: '));
      // each line that shows a doubted note carries the doubt exactly once, after the summary's own cut
      assert(n > 0 && lines.length === n && lines.every(l => l.split('in doubt ').length === 2), `R-5: ${name} shows the doubt line once per doubted note (${n})`, JSON.stringify(text));
    }
    assert(got.close.split('\n').some(l => l.includes(`| ${LINE}`)) && got.close.split('in doubt ').length === 2, 'R-5: the confirm list of a bead close shows it once', got.close);
  });
  await check('R-2: the close confirm list drops a refuted rule', async () => {
    const repo = makeRepo('kg-doubt-f2-');
    mkdirSync(join(repo.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(repo.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'ed-f2', project_name: 'ed-f2' }));
    const S = await createStorage('kuzu', join(repo.root, '.knowledge-graph', 'data', 'knowledge'));
    await mk(S, 'b1', { category: 'issue', issue_ref: 'kg-b1', issue_status: 'open', issue_priority: 'p2', blocked_by: [], content: 'Bead one' });
    await mk(S, 'good', { category: 'rule', summary: 'A rule that holds' });
    await mk(S, 'bad', { category: 'rule', summary: 'A rule that was refuted', lifecycle: 'refuted', confidence: 0.05 });
    for (const id of ['good', 'bad']) await S.createRelation(id, 'b1', 'RELATES_TO', { auto_created: 'false' });
    await S.close();
    const d = await startTempDaemon(repo.root);
    try {
      const closed = await d.rpc('issue_close', { issue_ref: 'kg-b1', reason: 'done', no_packet_reason: 'test' }) as any;
      assert(/A rule that holds/.test(closed.next_step ?? '') && !/was refuted/.test(closed.next_step ?? ''), 'R-2: the close confirm list leaves the refuted rule out', closed.next_step);
    } finally { await d.stop(); repo.cleanup(); }
  });
}

async function main(): Promise<void> {
  if (wanted('A')) await partA();
  if (wanted('B')) await partB();
  if (wanted('C')) await partC();
  if (wanted('D')) await partD();
  if (wanted('E')) await partE();
  if (wanted('F')) await partF();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
