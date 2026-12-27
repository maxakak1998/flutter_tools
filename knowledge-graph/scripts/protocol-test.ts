#!/usr/bin/env npx tsx
/**
 * protocol-test: workflow-tools W0 (wt 3A.2, 3A.3, 9; rulings WT-3, WT-8, WT-9) and the content entries of
 * artifacts.json (team-readiness 7.1, TR4 plan part c).
 * R: the rule file and artifacts.json. S: the 9 KG skills. L: the reader and the previous hashes. P: kg prime (dist).
 * Run: npx tsx scripts/protocol-test.ts [R|S|L|P]. P needs `npm run build`; HOME and KG_SESSIONS_DIR are temp folders.
 */
import { spawnSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RULE = join(ROOT, 'rules', 'knowledge-graph.md');
const SKILLS = ['knowledge-graph-guide', 'kg-storing', 'kg-exploring', 'kg-lifecycle', 'kg-life-knowledge', 'kg-session-state', 'kg-beads', 'kg-troubleshooting', 'kg-work'];
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const sha12 = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 12);

/** Registered MCP tools and their param names, read from src/client.ts (decision 19, WT-3). */
function registered(): Map<string, Set<string>> {
  const src = readFileSync(join(ROOT, 'src', 'client.ts'), 'utf-8');
  const keysIn = (text: string) => [...text.matchAll(/\b([a-z_]+)\s*:\s*(?:z\.|[A-Za-z]+(?:Schema|Enum)\b)/g)].map((x) => x[1]);
  // Shared schema objects spread into a tool's schema (e.g. `...attachTargetSchema` gives attachment_add its issue_ref).
  const shared = new Map<string, string[]>();
  for (const m of src.matchAll(/const (\w+)\s*=\s*\{\n([\s\S]*?)\n\s*\};/g)) shared.set(m[1], keysIn(m[2]));
  const hits = [...src.matchAll(/\b(?:proxyTool|clientTool|localTool)\(\s*'([a-z_]+)'/g)];
  const out = new Map<string, Set<string>>();
  hits.forEach((m, i) => {
    const seg = src.slice(m.index!, i + 1 < hits.length ? hits[i + 1].index! : src.length);
    const keys = new Set(keysIn(seg));
    for (const [, name] of seg.matchAll(/\.\.\.(\w+)/g)) for (const k of shared.get(name) ?? []) keys.add(k);
    out.set(m[1], keys);
  });
  return out;
}

/** The top-level commands of the CLI: the two-space-indented `case '<name>':` lines of the dispatch in src/cli.ts. */
function cliCommands(): Set<string> {
  const src = readFileSync(join(ROOT, 'src', 'cli.ts'), 'utf-8');
  return new Set([...src.matchAll(/^  case '([a-z][a-z-]*)':/gm)].map((m) => m[1]));
}

/**
 * TR4 review LOW-6: every `kg <sub>` in a code span or fenced block must be a command the CLI has, and every tool-like
 * snake_case name (knowledge_, issue_, state_, goal_, life_, session_, attachment_, decision_) must be a registered tool
 * or one of their param names (a plural such as issue_refs counts as its singular).
 */
function lintProtocolText(text: string, tools: Set<string>, params: Set<string>, cmds: Set<string>): string[] {
  const bad: string[] = [];
  const code = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]).concat([...text.matchAll(/^\s*(kg [^\n]*)$/gm)].map((m) => m[1]));
  for (const span of code) {
    const sub = /^kg\s+([a-z][a-z-]*)/.exec(span)?.[1];
    if (sub && !cmds.has(sub)) bad.push(`kg ${sub}: not a CLI command`);
  }
  for (const [name] of text.matchAll(/\b(?:knowledge|issue|state|goal|life|session|attachment|decision)_[a-z_]+\b/g)) {
    if (!tools.has(name) && !params.has(name) && !params.has(name.replace(/s$/, ''))) bad.push(`${name}: not a registered tool or param`);
  }
  return [...new Set(bad)];
}

/** Frontmatter name and description, and the body after the frontmatter. */
function skill(name: string): { fmName: string; description: string; body: string } | null {
  const p = join(ROOT, 'skills', name, 'SKILL.md');
  if (!existsSync(p)) return null;
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(p, 'utf-8'));
  if (!m) return { fmName: '', description: '', body: '' };
  const fm = m[1];
  const desc = (/^description:\s*(.+)$/m.exec(fm)?.[1] ?? '').trim().replace(/^"(.*)"$/, '$1');
  return { fmName: (/^name:\s*(.+)$/m.exec(fm)?.[1] ?? '').trim(), description: desc, body: m[2] };
}

function partR(): void {
  console.error('\n[Part R] the rule file and artifacts.json');
  assert(existsSync(RULE), 'R: rules/knowledge-graph.md exists');
  if (!existsSync(RULE)) return;
  const text = readFileSync(RULE, 'utf-8');
  const lines = text.split('\n');
  assert([...text].length <= 3000, 'R: the rule has at most 3,000 characters', `${[...text].length}`);
  assert(/^# Knowledge Graph protocol \(kg protocol v\d+\)$/.test(lines[0]), 'R: the version line comes first', lines[0]);
  assert(!text.startsWith('---') && !/^paths:/m.test(text), 'R: no frontmatter, no paths: (it must load in every session)');
  assert(lines[2]?.startsWith('Applies only when the `mcp__knowledge-graph__*` tools are present') === true, 'R: applicability line 1 (WT-8)', lines[2]);
  assert(lines[3]?.includes('nearest the working folder') === true, 'R: applicability line 2 (WT-8)', lines[3]);

  const reg = registered();
  assert(reg.has('goal_set') && reg.get('goal_set')!.has('issue_ref') && reg.has('goal_clear'), 'R: the registry parse sees W1\'s goal_set.issue_ref and goal_clear');
  assert(reg.get('attachment_add')?.has('issue_ref') === true, 'R: the registry parse resolves a spread schema (attachment_add.issue_ref)');
  const named = new Set<string>();
  for (const [, span] of text.matchAll(/`([^`]+)`/g)) {
    if (/^(mcp__|kg(\s|$)|\.|Refs:|life:)/.test(span)) continue;
    if (/^(kg-[a-z-]+|knowledge-graph-guide)$/.test(span)) { named.add(span); continue; }
    const t = /^([a-z]+(?:_[a-z]+)+)(?:\s*\{([^}]*)\})?$/.exec(span);
    if (!t) continue;
    assert(reg.has(t[1]), `R: tool ${t[1]} is registered (WT-3)`);
    for (const p of (t[2] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) assert(reg.get(t[1])?.has(p) === true, `R: param ${t[1]}.${p} is registered (WT-3)`);
  }
  for (const s of named) {
    const k = skill(s);
    assert(k !== null && k.fmName === s, `R: skill ${s} named by the rule exists with frontmatter name ${s}`);
  }
  for (const s of SKILLS) assert(named.has(s), `R: the rule names ${s}`);

  const list = JSON.parse(readFileSync(join(ROOT, 'artifacts.json'), 'utf-8')).artifacts as { kind: string; source: string; target: string; previous?: string[] }[];
  const rules = list.filter((e) => e.kind === 'rule');
  const skills = list.filter((e) => e.kind === 'skill');
  const hooks = list.filter((e) => e.kind === 'hooks');
  assert(rules.length === 1 && rules[0].source === 'rules/knowledge-graph.md' && rules[0].target === '.claude/rules/knowledge-graph.md', 'R: artifacts.json has the one rule entry');
  assert(skills.length === 9 && SKILLS.every((s) => skills.some((e) => e.source === `skills/${s}/SKILL.md` && e.target === `.claude/skills/${s}/SKILL.md`)), 'R: artifacts.json has the 9 skills, flat (wt 3A.3)');
  assert(hooks.length === 1 && hooks[0].source === 'scripts/setup-hooks.sh' && hooks[0].target === '.claude/hooks/', 'R: artifacts.json has the hooks entry');
  assert(!list.some((e) => e.source.includes('kg-pr-flow')), 'R: the retired kg-pr-flow is not an artifacts.json entry (replaced by kg-work in U6)');
  assert(list.every((e) => existsSync(join(ROOT, e.source))), 'R: every source exists');
  lintAll();
}

function lintAll(): void {
  const reg = registered();
  const tools = new Set(reg.keys());
  const params = new Set([...reg.values()].flatMap((v) => [...v]));
  const cmds = cliCommands();
  assert(cmds.has('prime') && cmds.has('pr') && cmds.has('links') && cmds.size >= 20, 'X: the CLI command list is read from src/cli.ts', [...cmds].join(' '));
  const sample = lintProtocolText('Run `kg foo` then `knowledge_frob {x}`, and `kg query` with `knowledge_list`.', tools, params, cmds);
  assert(sample.length === 2 && sample.some((b) => b.startsWith('kg foo')) && sample.some((b) => b.startsWith('knowledge_frob')), 'X: the lint flags `kg foo` and `knowledge_frob`, not a real command or tool', sample.join(' | '));
  const files = [['rules/knowledge-graph.md', RULE], ...SKILLS.map((n) => [`skills/${n}/SKILL.md`, join(ROOT, 'skills', n, 'SKILL.md')])];
  for (const [name, path] of files) {
    if (!existsSync(path)) continue;
    const bad = lintProtocolText(readFileSync(path, 'utf-8'), tools, params, cmds);
    assert(bad.length === 0, `X: ${name} names only real kg commands and registered tools`, bad.join(' | '));
  }
}

function partS(): void {
  console.error('\n[Part S] the 9 KG skills');
  const reg = registered();
  for (const s of SKILLS) {
    const k = skill(s);
    if (!k) { assert(false, `S: skills/${s}/SKILL.md exists`); continue; }
    assert(k.fmName === s, `S: ${s}: frontmatter name equals the folder`);
    assert(k.description.startsWith('Use when'), `S: ${s}: the description starts with "Use when" (wt 3A.3)`, k.description.slice(0, 60));
    assert([...k.description].length <= 300, `S: ${s}: the description has at most 300 characters`, `${[...k.description].length}`);
    for (const t of reg.keys()) if (new RegExp(`\\b${t}\\b`).test(k.description)) assert(k.body.includes(t), `S: ${s}: ${t}, named by the description, appears in the body (WT-9)`);
    assert(!k.body.includes('.claude/skills/knowledge-graph/'), `S: ${s}: no nested skill path in the body`);
  }
  const ss = skill('kg-session-state')!;
  assert(['current_issue', 'goal_set', 'goal_clear'].every((w) => ss.body.includes(w)), 'S: kg-session-state has the anchor and goal steps (WT-9)');
  assert(ss.body.includes('persists nothing') && !ss.body.includes('folds everything into a resume packet'), 'S: kg-session-state no longer says state_checkpoint persists (F12)');
  const guide = skill('knowledge-graph-guide')!;
  assert(guide.body.includes('goal_set') && guide.body.includes('goal_clear') && /\b48 MCP tools\b/.test(guide.body), 'S: the guide has goal_set, goal_clear and the tool count (WT-9)');
  const tr = skill('kg-troubleshooting')!;
  for (const code of ['daemon_unreachable', 'version_conflict', 'ollama_failed', 'not_found', 'validation', 'internal']) assert(tr.body.includes(`\`${code}\``), `S: kg-troubleshooting explains ${code} (WT-9)`);
  assert(/disagree/.test(skill('kg-exploring')!.body), 'S: kg-exploring has the "results disagree" step (WT-9)');
}

function partP(): void {
  console.error('\n[Part P] kg prime with and without the rule (dist)');
  const cli = join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cli)) { assert(false, 'P: dist/cli.js exists (run npm run build)'); return; }
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'kg-tr4-proto-')));
  try {
    const home = join(base, 'home');
    cpSync(join(ROOT, 'skills'), join(home, '.knowledge-graph', 'skills'), { recursive: true });   // what install.sh puts there
    const proj = join(base, 'proj');
    mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(proj, '.knowledge-graph', 'config.json'), '{"version":1,"project_id":"proto","project_name":"proto"}\n');
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
    for (const k of ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'TMUX_PANE']) delete env[k];
    Object.assign(env, { HOME: home, KG_SESSIONS_DIR: join(base, 'sessions'), CLAUDE_PROJECT_DIR: proj, PWD: proj });
    const prime = (source: string): string => {
      const r = spawnSync(process.execPath, [cli, 'prime'], { cwd: proj, env, encoding: 'utf-8', input: JSON.stringify({ source, session_id: `proto-${source}` }) });
      try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string; } catch { return `UNPARSABLE: ${r.stdout}${r.stderr}`; }
    };
    // BR-8: the hook prints one <kg hook="start"> block, never the static guide, the checklists or the missing-rule line.
    const noGuide = (c: string): boolean => !['READ (before editing)', 'ANCHOR (when', 'CAPTURE (when', 'KG rules (short)', 'KG protocol rule missing', 'MANDATORY: Context was compacted', 'RE-ANCHOR'].some((x) => c.includes(x));
    let ctx = prime('startup');
    assert(ctx.startsWith('<kg hook="start">') && ctx.endsWith('</kg>') && noGuide(ctx), 'P: without the rule: one start block, no static text', ctx.slice(0, 400));
    assert(!ctx.includes('.claude/skills/knowledge-graph/'), 'P: prime names no nested skill path');
    mkdirSync(join(proj, '.claude', 'rules'), { recursive: true });
    cpSync(RULE, join(proj, '.claude', 'rules', 'knowledge-graph.md'));
    ctx = prime('startup');
    assert(ctx.startsWith('<kg hook="start">') && !ctx.includes('# Knowledge Graph active'), 'P: with the rule: one start block, no header line', ctx.slice(0, 300));
    assert(noGuide(ctx), 'P: with the rule: no static header lines, no short rules block (wt 3A.1)', ctx.slice(0, 600));
    ctx = prime('compact');
    assert(ctx.startsWith('<kg hook="start">') && noGuide(ctx), 'P: compact with the rule: the same block, no checklist');
    ctx = prime('resume');
    assert(ctx.startsWith('<kg hook="start">') && noGuide(ctx), 'P: resume with the rule: the same block, no re-anchor advice');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

async function partL(): Promise<void> {
  console.error('\n[Part L] the reader accepts artifacts.json; previous holds only earlier versions');
  const A = await import('../src/artifacts.js');
  let list: { kind: string; source: string; previous?: string[] }[] = [];
  try { list = A.readArtifactList(ROOT); assert(true, 'L: readArtifactList accepts the shipped artifacts.json'); }
  catch (e) { assert(false, 'L: readArtifactList accepts the shipped artifacts.json', (e as Error).message); }
  for (const e of list.filter((x) => x.kind === 'skill')) {
    const current = sha12(readFileSync(join(ROOT, e.source), 'utf-8'));
    const isNew = e.source === 'skills/kg-work/SKILL.md'; // new in U6: nothing earlier shipped, so `previous` may be absent until its first change (U7 adds one)
    assert(isNew || (Array.isArray(e.previous) && e.previous.length > 0), `L: ${e.source} lists its earlier versions (decision 7)`);
    assert(!(e.previous ?? []).includes(current), `L: ${e.source}: previous does not hold the current version`);
  }
  assert(/^[0-9a-f]{16}$/.test(A.artifactsHash(ROOT)), 'L: artifactsHash computes over the shipped set');
}

async function main(): Promise<void> {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('protocol test (W0)');
  try {
    if (want('R')) partR();
    if (want('S')) partS();
    if (want('P')) partP();
    if (want('L')) await partL();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
