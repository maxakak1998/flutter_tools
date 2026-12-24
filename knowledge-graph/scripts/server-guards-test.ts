/**
 * server-guards-test.ts — the KG server itself refuses a store, new version, promotion or validation that breaks a KG rule.
 * A scratch project with NO hook installed, a temp daemon with the fake Ollama, and real session parts (`kg serve`) over stdio.
 *
 * Run: npx tsx scripts/server-guards-test.ts   (after npm run build)
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(ok: unknown, name: string, detail = ''): void {
  if (ok) passed++;
  else { failed++; console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); }
}

/** A block runs on its own, so one failing block does not hide the next. */
async function block(name: string, run: () => Promise<void>): Promise<void> {
  console.error(`\n[${name}]`);
  const before = failed;
  try { await run(); } catch (e) { failed++; console.error(`  ❌ crash: ${e instanceof Error ? e.stack : String(e)}`); }
  console.error(failed === before ? '  ok' : `  BLOCK FAILED: ${name}`);
}

// ---------------------------------------------------------------- the refusal texts (the lines kg-tool-guard.sh prints)
const TOPICS = [
  'BLOCKED: Call knowledge_list first to check existing domains before storing.',
  "This prevents domain fragmentation (e.g., 'di' vs 'dependency-injection').",
  'Run knowledge_list, scan the returned domains, reuse a matching one, then retry.',
].join('\n');
const EVIDENCE = "BLOCKED: knowledge_validate requires 'evidence' field.";

// ---------------------------------------------------------------- session parts over stdio
interface Envelope { ok: boolean; data?: any; error?: { code: string; message: string; retryable: boolean } }
interface Session { call(name: string, args: Record<string, unknown>): Promise<Envelope>; stop(): void }

async function waitFor(cond: () => boolean, ms = 30000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return cond();
}

function openSession(root: string, home: string, id: string): Session {
  const env = {
    ...process.env, HOME: home, KG_SESSIONS_DIR: join(root, '..', 'sessions'), CLAUDE_CODE_SESSION_ID: id, CLAUDE_PROJECT_DIR: '',
    KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: String(process.pid),
  };
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [CLI, 'serve'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout.on('data', (x) => { buf += x.toString(); });
  const lines = () => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + '\n');
  let n = 1;
  return {
    stop: () => { child.kill('SIGTERM'); },
    async call(name, args) {
      if (n === 1) {
        send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
        await waitFor(() => lines().some((m) => m.id === 1));
        send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      }
      const mine = ++n;
      send({ jsonrpc: '2.0', id: mine, method: 'tools/call', params: { name, arguments: args } });
      await waitFor(() => lines().some((m) => m.id === mine));
      const result = lines().find((m) => m.id === mine)?.result;
      const text: string = result?.content?.[0]?.text ?? '';
      try { return JSON.parse(text) as Envelope; }
      catch { throw new Error(`${name}: not an envelope: ${JSON.stringify(result ?? null).slice(0, 400)}`); }
    },
  };
}

// ---------------------------------------------------------------- store inputs
let seq = 0;
function meta(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { summary: `guard note ${++seq}`, keywords: ['guard', `n${seq}`], domain: 'guards', category: 'fact', importance: 'medium', ...extra };
}
const note = (extra: Record<string, unknown> = {}) => ({ content: `A distinct guard statement number ${seq + 1}.`, metadata: meta(extra) });

async function main(): Promise<void> {
  const fx = makePrProject({ prefix: 'kg-guards-' });
  const d = await startTempDaemon(fx.root);
  const sessions: Session[] = [];
  const open = (id: string) => { const s = openSession(fx.root, fx.home, id); sessions.push(s); return s; };
  /** What a refused call must leave as it was: the number of chunks and every field of each. */
  const snapshot = async (): Promise<string> => {
    const all = await d.rpc('knowledge_list', { limit: 500 }) as { chunks: Array<Record<string, unknown>> };
    return JSON.stringify(all.chunks.map(({ effective_confidence: _e, access_count: _a, ...c }) => c).sort((a, b) => String(a.id).localeCompare(String(b.id))));
  };
  /** The call is refused with `text`, as a validation error, and nothing changed. */
  async function refused(s: Session, tool: string, args: Record<string, unknown>, text: string | string[], name: string): Promise<void> {
    const before = await snapshot();
    const r = await s.call(tool, args);
    const message = r.error?.message ?? '';
    assert(r.ok === false && (Array.isArray(text) ? text : [text]).every((t) => message.includes(t)), `${name}: refused with the rule's text`, JSON.stringify(r).slice(0, 400));
    assert(r.error?.code === 'validation' && r.error.retryable === false, `${name}: validation, not retryable`, `${r.error?.code} ${r.error?.retryable}`);
    assert(await snapshot() === before, `${name}: nothing saved or changed`);
  }
  async function passes(s: Session, tool: string, args: Record<string, unknown>, name: string): Promise<any> {
    const r = await s.call(tool, args);
    assert(r.ok === true, `${name}: goes through`, JSON.stringify(r).slice(0, 400));
    return r.data;
  }

  try {
    assert(!existsSync(join(fx.root, '.claude', 'hooks', 'kg-tool-guard.sh')), 'the scratch project has no guard script');
    const s = open('guards-lead');

    await block('rule BR-1: topics list first (R-1, E-2, E-3)', async () => {
      await refused(s, 'knowledge_store', note(), TOPICS, 'the first call is a store');
      await refused(s, 'knowledge_store', { ...note(), topics_listed: true }, TOPICS, 'the caller sets topics_listed itself');
      const bad = await s.call('knowledge_list', { limit: -1 });
      assert(bad.ok === false, 'a knowledge_list that fails', JSON.stringify(bad).slice(0, 300));
      await refused(s, 'knowledge_store', note(), TOPICS, 'after a failed knowledge_list');
      await passes(s, 'knowledge_list', {}, 'knowledge_list');
      await passes(s, 'knowledge_store', note(), 'a store after knowledge_list');
    });
    await s.call('knowledge_list', {}); // the later blocks do not depend on the block above

    await block('rule BR-2: kind and source (R-2)', async () => {
      for (const category of ['insight', 'question']) {
        await refused(s, 'knowledge_store', note({ category }), `BLOCKED: Category '${category}' requires a source field.`, `${category} without a source`);
        await refused(s, 'knowledge_store', note({ category, source: 'guess' }), `BLOCKED: Invalid source 'guess' for category '${category}'.`, `${category} with a bad source`);
        for (const source of ['user-confirmed:a', 'observed:a', 'code-review:a', 'discussion-with-user:a']) {
          await passes(s, 'knowledge_store', note({ category, source }), `${category} with ${source}`);
        }
      }
      for (const category of ['fact', 'rule', 'workflow']) {
        for (const source of ['observed:a', 'code-review:a']) {
          await refused(s, 'knowledge_store', note({ category, source }), `BLOCKED: Category '${category}' cannot use source '${source}'.`, `${category} with ${source}`);
        }
        await passes(s, 'knowledge_store', note({ category, source: 'user-confirmed:a' }), `${category} with user-confirmed`);
        await passes(s, 'knowledge_store', note({ category }), `${category} without a source`);
      }
      await refused(s, 'knowledge_store', note({ source: 'observed:embedding notes not found' }), "cannot use source 'observed:embedding notes not found'", 'E-5: a source that holds "embedding"');
    });

    await block('rule BR-3: relations (R-3)', async () => {
      await refused(s, 'knowledge_store', note({ entities: ['Betslip', 'Wallet'] }), 'BLOCKED: Chunk has 2 entities but no relations.', 'two entities, no relation');
      await passes(s, 'knowledge_store', note({ entities: ['Betslip', 'Wallet'], relations: [{ from_entity: 'Betslip', to_entity: 'Wallet', relation: 'depends_on' }] }), 'two entities with a relation');
      await passes(s, 'knowledge_store', note({ entities: ['Betslip'] }), 'one entity');
      await refused(s, 'knowledge_store', note({ category: 'insight', source: 'guess', entities: ['A1', 'B1'] }),
        ["BLOCKED: Invalid source 'guess'", 'BLOCKED: Chunk has 2 entities but no relations.'], 'E-1: two rules at once');
      const fresh = open('guards-three');
      const r = await fresh.call('knowledge_store', note({ category: 'insight', source: 'guess', entities: ['A1', 'B1'] }));
      const message = r.error?.message ?? '';
      const at = ['Call knowledge_list first', "Invalid source 'guess'", '2 entities but no relations'].map((t) => message.indexOf(t));
      assert(at.every((i) => i >= 0) && at[0] < at[1] && at[1] < at[2], 'E-1: one refusal holds the three texts in order', message);
    });

    const stored = async (extra: Record<string, unknown> = {}): Promise<string> =>
      (await d.rpc('knowledge_store', note(extra)) as { id: string }).id;

    await block('rule BR-4: a new version to insight or question (R-4, E-7)', async () => {
      const id = await stored({ category: 'rule' });
      for (const category of ['insight', 'question']) {
        await refused(s, 'knowledge_evolve', { id, new_content: 'changed', new_metadata: { category }, reason: 'r' },
          `BLOCKED: Cannot evolve category to '${category}'. Store as '${category}' first via knowledge_store with proper source.`, `evolve to ${category}`);
      }
      await passes(s, 'knowledge_evolve', { id, new_content: 'a new text of the rule', new_metadata: { category: 'workflow' }, reason: 'r' }, 'evolve to workflow');
      await passes(s, 'knowledge_evolve', { id, new_content: 'one more text of the rule', reason: 'r' }, 'E-7: evolve without new_metadata');
    });

    await block('rule BR-5: a promotion names four proofs (R-5)', async () => {
      const id = await stored();
      await refused(s, 'knowledge_promote', { id, reason: '[docs:a]' }, 'BLOCKED: Golden evidence incomplete. Missing: [code:] [tests:] [task:]', 'only a document');
      await refused(s, 'knowledge_promote', { id, reason: 'none' }, 'Missing: [docs:] [code:] [tests:] [task:]', 'no proof');
      await passes(s, 'knowledge_promote', { id, reason: '[docs:a] [code:b:1] [tests:c] [task:d]' }, 'all four');
    });

    await block('rule BR-6: a validation has evidence (R-6, E-4)', async () => {
      const id = await stored();
      for (const [name, extra] of [['missing', {}], ['empty', { evidence: '' }], ['only spaces', { evidence: '   ' }]] as const) {
        await refused(s, 'knowledge_validate', { id, action: 'confirm', ...extra }, EVIDENCE, `evidence ${name}`);
      }
      await passes(s, 'knowledge_validate', { id, action: 'confirm', evidence: 'code:a:1' }, 'confirm with evidence');
    });

    await block('helper agent (R-10)', async () => {
      await passes(s, 'knowledge_store', { ...note(), agent_id: 'helper1' }, 'a helper store after the lead read the list');
    });

    await block('restart of the session part (R-9)', async () => {
      const first = open('guards-restart');
      await passes(first, 'knowledge_list', {}, 'first session part: list');
      await passes(first, 'knowledge_store', note(), 'first session part: store');
      first.stop();
      const second = open('guards-restart');
      await refused(second, 'knowledge_store', note(), TOPICS, 'new session part: first store');
      await passes(second, 'knowledge_list', {}, 'new session part: list');
      await passes(second, 'knowledge_store', note(), 'new session part: store after list');
    });

    await block('a direct RPC without topics_listed (R-11)', async () => {
      const ok = await d.rpc('knowledge_store', note()) as { id?: string };
      assert(!!ok.id, 'a correct store is saved', JSON.stringify(ok).slice(0, 200));
      let message = '';
      try { await d.rpc('knowledge_store', note({ category: 'insight' })); } catch (e) { message = (e as Error).message; }
      assert(message.startsWith("BLOCKED: Category 'insight' requires a source field.") && !message.includes('knowledge_list'), 'a broken rule is refused, without the topics text', message);
    });

    await block('beads, decisions and lessons are not guarded (R-12, E-6)', async () => {
      const fresh = open('guards-unguarded');
      await passes(fresh, 'issue_create', { title: 'a bead before the list', description: 'a body for the guard test' }, 'issue_create');
      await passes(fresh, 'decision_record', { content: 'We keep the guard rules in the server.', summary: 'Guards in the server', domain: 'guards', keywords: ['guard'], work: ['none'] }, 'decision_record');
      await passes(fresh, 'life_store', { content: 'A lesson stored before the list.', metadata: { summary: 'lesson before list', keywords: ['guard'], domain: 'guards', category: 'insight', importance: 'medium', tags: ['life:gotcha'] } }, 'life_store');
      const two = await d.rpc('decision_record', { content: 'Betslip and Wallet stay apart.', summary: 'Betslip and Wallet apart', domain: 'guards', keywords: ['guard'], work: ['none'], entities: ['Betslip', 'Wallet'] }) as { id?: string };
      assert(!!two.id, 'a decision with two entities and no relation is saved', JSON.stringify(two).slice(0, 200));
    });

    await block('web page and sync are not guarded (R-12)', async () => {
      const other = makePrProject({ prefix: 'kg-guards-peer-' });
      let peer: TempDaemon | null = null;
      try {
        peer = await startTempDaemon(other.root);
        const trigger = async (url: string, content: string, metadata: Record<string, unknown>) => {
          const res = await fetch(`${url}/api/trigger/store`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, metadata }) });
          return { status: res.status, body: await res.json() as { id?: string } };
        };
        const web = await trigger(d.url, 'A web page insight without a source.', meta({ category: 'insight' }));
        assert(web.status === 200 && !!web.body.id, '/api/trigger/store answers a store without a source', JSON.stringify(web));
        // The teammate's KG accepted a fact from observed: (an older version). No current server writes one, so the exported file is edited.
        const sent = await peer.rpc('knowledge_store', { content: 'A teammate fact that was only observed in code.', metadata: meta({ summary: 'peer observed fact', source: 'user-confirmed:peer' }) }) as { id?: string };
        assert(!!sent.id, 'the peer stores the fact', JSON.stringify(sent));
        const from = join(other.kgDir, 'sync', 'chunks');
        await peer.stop();
        peer = null;
        const to = join(fx.kgDir, 'sync', 'chunks');
        mkdirSync(to, { recursive: true });
        const files = existsSync(from) ? readdirSync(from).filter((f) => readFileSync(join(from, f), 'utf-8').includes('user-confirmed:peer')) : [];
        assert(files.length === 1, 'the peer exported the fact', String(files.length));
        for (const f of files) writeFileSync(join(to, f), readFileSync(join(from, f), 'utf-8').replace('user-confirmed:peer', 'observed:peer'));
        await d.rpc('knowledge_store', note()); // a write imports the sync folder with no cooldown
        const got = await d.rpc('knowledge_list', { filters: { source: 'observed:peer' } }) as { total: number };
        assert(got.total === 1, 'the pulled fact with an observed: source is imported', String(got.total));
      } finally {
        if (peer) await peer.stop();
        other.cleanup();
      }
    });
  } finally {
    for (const s of sessions) s.stop();
    await d.stop();
    fx.cleanup();
    rmSync(join(fx.home, 'sessions'), { recursive: true, force: true });
  }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
