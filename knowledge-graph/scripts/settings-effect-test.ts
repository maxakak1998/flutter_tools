#!/usr/bin/env npx tsx
/**
 * Each setting has a test that shows its effect (bead knowle-eq0modt). EFFECT names, per setting, the test file and the text of the
 * check that sets it in a settings layer and sees kg act on it; a setting without an entry fails, so a new setting comes with its test.
 * Part B holds the effects no other file shows. No daemon, no model.
 */
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { SETTING_KINDS } from '../src/pr/known-settings.js';
import { loadSettings } from '../src/pr/settings.js';
import { sealedRunnerRefusal } from '../src/pr/runner.js';
import { linksSettings } from '../src/links/config.js';
import { computeRelated } from '../src/links/related.js';
import { showRelated } from '../src/links/show-related.js';
import { runGate } from '../src/pr/gate.js';
import { runExport } from '../src/pr/export.js';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { makeGoodPacketCopy, writeCurrentVerdict } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { lint } from './fixtures/pr-lint-helpers.js';

let passed = 0;
let failed = 0;
/** The names of the checks that ran: an entry of this file must have one of them. */
const ran: string[] = [];
function assert(condition: boolean, name: string, detail?: string): void {
  ran.push(name);
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const HERE = 'settings-effect-test.ts';
/** setting -> [test file, a text of the check in it]; a text instead of a pair says why there is no effect to show. */
const EFFECT: Record<string, [string, string] | string> = {
  'pr.version': 'written into each file, read by nothing', 'pr.gate.modes': 'retired', 'pr.handover': 'retired', 'pr.hotfix': 'retired',
  'pr.enabled': ['pr-settings-test.ts', 'U5a: enabled: false counts as missing'],
  'pr.target_branch': ['module-coverage-test.ts', 'an unknown target branch: exit 2'],
  'pr.remote': ['board-git-test.ts', 'with pr.remote set to upstream'],
  'pr.body_footer': ['pr-export-test.ts', 'R-2: small fixture: the body with a footer is the plain body plus a blank line'],
  'pr.epic_reviewer.runner': ['pr-agent-review-test.ts', 'a custom runner is refused for the review'],
  'pr.epic_reviewer.model': ['pr-agent-review-test.ts', 'epic_reviewer.model reaches the Epic review start line'],
  'pr.epic_reviewer.timeout_seconds': ['pr-agent-review-test.ts', 'a reviewer that never answers is killed'],
  'pr.epic_reviewer.max_rounds': ['review-rulings-test.ts', 'E-11: round 1 of 4 / 6 / 3 / 5'],
  'pr.output_reviewer.runner': ['pr-agent-review-test.ts', 'E-9: the output review names pr.output_reviewer.runner'],
  'pr.output_reviewer.model': ['pr-agent-review-test.ts', 'E-4: a sonnet output reviewer is refused'],
  'pr.output_reviewer.timeout_seconds': ['pr-agent-review-test.ts', 'E-2: the output review is cut at its own 2 s'],
  'pr.output_reviewer.max_rounds': ['review-rulings-test.ts', 'E-11: round 1 of 4 / 6 / 3 / 5'],
  'pr.code_validator.runner': [HERE, 'pr.code_validator.runner: '],
  'pr.code_validator.model': ['pr-sealed-validate-test.ts', 'a configured model and budget go into the fixed command'],
  'pr.code_validator.timeout_seconds': ['effect-list-test.ts', 'R-4: a first run above the time limit of the check is runner_timeout'],
  'pr.code_validator.required': [HERE, 'pr.gate.accepted_status: '],
  'pr.gate.accepted_status': [HERE, 'pr.gate.accepted_status: '],
  'pr.gate.require_bead_ref': ['pr-lint-test.ts', 'pr.gate.require_bead_ref false skips B5'],
  'pr.evidence.tail_lines': ['pr-evidence-test.ts', 'tail keeps evidence.tail_lines lines'],
  'pr.hosts.github': [HERE, 'pr.hosts.github: '], 'pr.hosts.gitlab': [HERE, 'pr.hosts.gitlab: '],
  'pr.grounding.min_confidence': [HERE, 'pr.grounding.min_confidence: '],
  'pr.grounding.architect_docs': ['module-impact-test.ts', 'E-8: a configured folder that does not exist asks nothing'],
  'pr.runners': ['pr-sealed-validate-test.ts', 'a configured model and budget go into the fixed command'],
  'pr.approvals': ['approvals-switch-test.ts', 'with owner writes one pending record'],
  'agents.launchers': ['pr-runner-test.ts', 'a user launcher ["ccs","claude"] gives exactly the argv'],
  'links.ticket_pattern': [HERE, 'links.ticket_pattern: '], 'links.refs_only_since': [HERE, 'links.refs_only_since: '],
  'links.ignore_paths': ['worktree-settings-test.ts', 'R-3: the files of a bead leave out what main ignores'],
  'links.text_paths': [HERE, 'links.text_paths: '], 'links.source_paths': [HERE, 'links.source_paths: '],
  'links.sweep_files': [HERE, 'links.sweep_files: '],
  'links.code_min_score': [HERE, 'links.code_min_score: '], 'links.code_relative_floor': [HERE, 'links.code_relative_floor: '],
  'links.meaning_floor': [HERE, 'links.meaning_floor: '], 'links.hub_chunk_beads': [HERE, 'links.hub_chunk_beads: '],
  'links.knowledge_floor': [HERE, 'links.knowledge_floor: '],
  'links.git_timeout_ms': ['bead-files-test.ts', 'prime past links.git_timeout_ms: not checked'],
  'modules.coverage': ['module-coverage-test.ts', "scenario('R-1: shared on'"],
  'modules.impact': ['module-impact-test.ts', 'R-2: first write names the counts'],
  'modules.pre_edit': ['module-awareness-test.ts', 'BR-7: off shows nothing'],
  'modules.import_graph.path': ['boundaries-cli-test.ts', 'R-8: D1 for the touched module'],
  'modules.import_graph.command': ['boundaries-cli-test.ts', 'D3 for a stale graph names the command'],
};
{
  const without = [...SETTING_KINDS.keys()].filter(k => !(k in EFFECT));
  assert(without.length === 0, 'each setting kg knows names the test that shows its effect', without.join(', '));
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-set-eff-')));
const noUser = { userFile: join(tmp, 'none.json'), env: {} };
/** The links settings as kg reads them from the shared file of `root`. */
const links = (root: string, l: Record<string, unknown>) => { mkdirSync(join(root, '.knowledge-graph'), { recursive: true }); writeFileSync(join(root, '.knowledge-graph', 'settings.json'), JSON.stringify({ links: l })); return linksSettings(root, noUser); };

// ---- the change flow ----
{
  const g = await makeGoodPacketCopy({ shared: { code_validator: { required: true } } });
  try {
    const f = join(g.kgDir, 'settings.json');
    const shared = (edit: (pr: any) => void): void => { const s = JSON.parse(readFileSync(f, 'utf-8')); edit(s.pr); writeFileSync(f, JSON.stringify(s)); };
    const v3 = async () => (await runGate({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} } as any)).violations.some(v => v.rule === 'V3');
    await writeCurrentVerdict(g, { status: 'needs_review' });
    const before = await v3();
    shared(pr => { pr.gate = { ...pr.gate, accepted_status: ['pass', 'needs_review'] }; });
    assert(before && !await v3(), 'pr.gate.accepted_status: a status in the list passes the gate, one outside it is V3');
    const sp = join(g.dir, 'sources.json');
    const src = JSON.parse(readFileSync(sp, 'utf-8'));
    src['BR-3'] = [{ kind: 'kg', id: '9d01aa27', category: 'rule', lifecycle: 'validated', confidence: 0.7, summary: 'x' }];
    writeFileSync(sp, JSON.stringify(src));
    const g3 = async () => (await lint(g)).violations.filter(v => v.rule === 'G3').map(v => v.reason).join();
    const low = await g3();
    shared(pr => { pr.grounding = { ...pr.grounding, min_confidence: 0.9 }; });
    assert(low === '' && (await g3()).includes('below 0.9'), 'pr.grounding.min_confidence: a source under it is G3', low);
    shared(pr => { pr.grounding = { ...pr.grounding, min_confidence: 0.5 }; });
    gitc(g.root, 'remote', 'set-url', 'origin', 'https://git.corp.example/o/r');
    const next = async () => { const r = await runExport({ root: g.root, packetId: g.id, sessionId: '', draft: true, userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} } as any); return r.lines.join('\n'); };
    const both = await next();
    shared(pr => { pr.hosts = { github: ['git.corp.example'], gitlab: [] }; });
    const gh = await next();
    shared(pr => { pr.hosts = { github: [], gitlab: ['git.corp.example'] }; });
    const glab = await next();
    const has = (t: string) => `${/gh pr create/.test(t)},${/glab mr create/.test(t)}`;
    assert(has(both) === 'true,true' && has(gh) === 'true,false', 'pr.hosts.github: the export names gh for a host in the list', `${has(both)} ${has(gh)}`);
    assert(has(glab) === 'false,true', 'pr.hosts.gitlab: the export names glab for a host in the list', has(glab));
  } finally { g.cleanup(); }
}

{
  const root = join(tmp, 'runner'); mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(root, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: { code_validator: { runner: 'mine' } } }));
  const s = loadSettings({ projectRoot: root, ...noUser });
  assert((sealedRunnerRefusal('code_validator', s) ?? '').startsWith('validation needs the built-in claude runner, not "mine"'), 'pr.code_validator.runner: another runner is refused before any start');
}

// ---- links, the code kind ----
{
  const root = join(tmp, 'text'); mkdirSync(root);
  const git = (...a: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { encoding: 'utf-8' });
  git('init', '-q', '-b', 'main');
  const commit = (msg: string, files: Record<string, string>) => { for (const [f, s] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); } git('add', '--', ...Object.keys(files)); git('commit', '-q', '-m', msg); };
  commit('feat: names\n\nRefs: kg-0000001', { 'i18n/vi.json': JSON.stringify({ a: { hello: 'Xin chao ban' } }) });
  commit('feat: screen\n\nRefs: kg-0000002', { 'lib/a.dart': "tr('a.hello')\n" });
  commit('fix: label for #4821', { 'lib/b.dart': 'UniqueLabel\n' });
  commit('docs: about kg-0000003', { 'docs/n.md': 'UniqueLabel\n' });
  commit('chore: many\n\nRefs: kg-0000004', { 'x/1': 'SweepWord\n', 'x/2': '2\n', 'x/3': '3\n' });
  const beads = [1, 2, 3, 4, 5].map(n => ({ ref: `kg-000000${n}`, title: n === 5 ? 'Label is wrong #4821' : `Bead ${n}`, status: 'open', source: '', bead_links: [] }));
  const found = (text: string, l: Record<string, unknown>): string => computeRelated({ subject: { text }, base: { beads, meaning: [], current_issue: null, missing: [] }, root, kgDir: join(root, '.knowledge-graph'), settings: links(root, l) } as any).links.map(x => x.ref.slice(-1)).sort().join('');
  const pair = (name: string, a: string, wantA: string, b: string, wantB: string) => assert(a === wantA && b === wantB, name, `${a} / ${b}`);
  pair('links.text_paths: a text is found through the translation files it names', found('Xin chao ban', {}), '1', found('Xin chao ban', { text_paths: ['i18n/**'] }), '12');
  pair('links.ticket_pattern: a commit that names a ticket of this form leads to the bead', found('UniqueLabel', {}), '', found('UniqueLabel', { ticket_pattern: '#\\d+' }), '5');
  pair('links.refs_only_since: before the date a bead named in free text counts', found('UniqueLabel', {}), '', found('UniqueLabel', { refs_only_since: '2999-01-01' }), '3');
  pair('links.source_paths: only commits in these paths are searched', found('SweepWord', {}), '4', found('SweepWord', { source_paths: ['lib'] }), '');
  commit('feat: rare\n\nRefs: kg-0000001', { 'r.txt': 'r\n' });
  commit('feat: common\n\nRefs: kg-0000002', { 's.txt': 's\n' });
  commit('chore: again', { 's.txt': 'ss\n' });
  const touched = (l: Record<string, unknown>): string => computeRelated({ subject: { paths: ['r.txt', 's.txt'] }, base: { beads, meaning: [], current_issue: null, missing: [] }, root, kgDir: join(root, '.knowledge-graph'), settings: links(root, l) } as any).links.map(x => x.ref.slice(-1)).sort().join('');
  pair('links.code_min_score: a bead with a score under this is left out', touched({ code_min_score: 0 }), '12', touched({ code_min_score: 100 }), '');
  pair('links.code_relative_floor: a bead under this share of the best score is left out', touched({ code_min_score: 0 }), '12', touched({ code_min_score: 0, code_relative_floor: 0.8 }), '1');
  pair('links.sweep_files: a commit with more files than this is left out', found('SweepWord', {}), '4', found('SweepWord', { sweep_files: 2 }), '');
}
// ---- links, the kinds that need the store ----
{
  const root = join(tmp, 'show'); mkdirSync(root);
  const unit = (x: number): number[] => new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? x : j === 1 ? Math.sqrt(1 - x * x) : 0));
  const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  try {
    const mk = (id: string, over: Record<string, unknown>) => S.createChunk({ id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: unit(0), source: '', category: 'decision', domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: [], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...over } as any);
    const ref = (n: number): string => `kg-${String(n).padStart(7, '0')}`;
    for (let n = 1; n <= 20; n++) await mk(`b${n}`, { category: 'issue', issue_ref: ref(n), issue_status: 'open', issue_priority: 'p2', blocked_by: [], embedding: unit(n === 1 ? 1 : n === 4 ? 0.7 : 0) });
    for (const [id, to] of [['two', [1, 2]], ['three', [1, 8, 9]]] as Array<[string, number[]]>) { await mk(id, {}); for (const n of to) await S.createRelation(id, `b${n}`, 'RELATES_TO', { auto_created: 'false' }); }
    const seen = async (l: Record<string, unknown>, kind: string) => (await showRelated(S, { embed: async () => unit(1) } as any, ref(1), { kgDir: join(root, '.knowledge-graph'), root, settings: links(root, l) })).links.filter(x => x.kind === kind).map(x => Number(x.ref.slice(-3))).sort((a, b) => a - b).join();
    const m = [await seen({}, 'meaning'), await seen({ meaning_floor: 0.8 }, 'meaning')];
    assert(m.join('|') === '4|', 'links.meaning_floor: a bead less alike than this is no hint', m.join('|'));
    const k = [await seen({}, 'knowledge'), await seen({ knowledge_floor: 1 }, 'knowledge'), await seen({ knowledge_floor: 1, hub_chunk_beads: 2 }, 'knowledge')];
    assert(k[0] === '2' && k[1] === '2,8,9', 'links.knowledge_floor: a bead under this score is not shown', k.join('|'));
    assert(k[2] === '2', 'links.hub_chunk_beads: a chunk linked to more beads than this adds nothing', k.join('|'));
  } finally { await S.close(); }
}
// after the last check: in this file the list above holds each text itself, so only a check that ran counts
{
  const holds = ([file, text]: [string, string]): boolean => file === HERE ? ran.some(n => n.startsWith(text)) : readFileSync(new URL(file, import.meta.url), 'utf-8').includes(text);
  const gone = Object.entries(EFFECT).filter(([k, at]) => !SETTING_KINDS.has(k) || (Array.isArray(at) && !holds(at)));
  assert(gone.length === 0, 'each named test holds the named check', gone.map(([k, at]) => `${k}: ${at}`).join(' | '));
}
rmSync(tmp, { recursive: true, force: true });
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
