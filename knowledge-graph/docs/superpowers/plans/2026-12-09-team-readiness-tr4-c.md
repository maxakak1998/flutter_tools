# Team readiness TR4, part c: the protocol content (W0), the upcoz-mobile clone check, docs (lane "content", tasks C1-C5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, decisions and lanes: `docs/superpowers/plans/2026-12-09-team-readiness-tr4.md`. The "Rules for every task" are in part a (`2026-12-09-team-readiness-tr4-a.md`); they apply here word for word. Source of the content: `docs/superpowers/specs/2026-12-09-kg-workflow-tools-design.md` 3A.2 (rule), 3A.3 (skills), 9 (`protocol-test`); rulings WT-3, WT-8, WT-9.

`scripts/protocol-test.ts` has four parts: `R` (the rule and `artifacts.json`, C1), `S` (the 8 skills, C2), `L` (the reader and the `previous` hashes, C3), `P` (`kg prime`, written by C2, made green by B4). No argument runs all.

---

## Task C1: the rule file v1, the first `artifacts.json`, `protocol-test` Part R

**Files:**
- Create: `rules/knowledge-graph.md`
- Create: `artifacts.json` (repository root, beside `package.json`)
- Create: `scripts/protocol-test.ts` (skeleton + Part R)

- [ ] **Step 1: consult**

`kg query "protocol rule knowledge-graph.md moments tools skills"` (unpiped). `mkdir -p /tmp/kg-tr4`.

- [ ] **Step 2: write `scripts/protocol-test.ts` with Part R**

```ts
#!/usr/bin/env npx tsx
/**
 * protocol-test: workflow-tools W0 (wt 3A.2, 3A.3, 9; rulings WT-3, WT-8, WT-9) and the content entries of
 * artifacts.json (team-readiness 7.1, TR4 plan part c).
 * R: the rule file and artifacts.json. S: the 8 KG skills. L: the reader and the previous hashes. P: kg prime (dist).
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
const SKILLS = ['knowledge-graph-guide', 'kg-storing', 'kg-exploring', 'kg-lifecycle', 'kg-life-knowledge', 'kg-session-state', 'kg-beads', 'kg-troubleshooting'];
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
  for (const m of src.matchAll(/const (\w+)\s*=\s*\{([\s\S]*?)\n\s*\};/g)) shared.set(m[1], keysIn(m[2]));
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
  for (const s of [...SKILLS, 'kg-pr-flow']) assert(named.has(s), `R: the rule names ${s}`);

  const list = JSON.parse(readFileSync(join(ROOT, 'artifacts.json'), 'utf-8')).artifacts as { kind: string; source: string; target: string; previous?: string[] }[];
  const rules = list.filter((e) => e.kind === 'rule');
  const skills = list.filter((e) => e.kind === 'skill');
  const hooks = list.filter((e) => e.kind === 'hooks');
  assert(rules.length === 1 && rules[0].source === 'rules/knowledge-graph.md' && rules[0].target === '.claude/rules/knowledge-graph.md', 'R: artifacts.json has the one rule entry');
  assert(skills.length === 8 && SKILLS.every((s) => skills.some((e) => e.source === `skills/${s}/SKILL.md` && e.target === `.claude/skills/${s}/SKILL.md`)), 'R: artifacts.json has the 8 skills, flat (wt 3A.3)');
  assert(hooks.length === 1 && hooks[0].source === 'scripts/setup-hooks.sh' && hooks[0].target === '.claude/hooks/', 'R: artifacts.json has the hooks entry');
  assert(!list.some((e) => e.source.includes('kg-pr-flow')), 'R: kg-pr-flow is not an artifacts.json entry (decision 8)');
  assert(list.every((e) => existsSync(join(ROOT, e.source))), 'R: every source exists');
}

// Parts S (C2), P (C2), L (C3) are added by their tasks.

function main(): void {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('protocol test (W0)');
  try {
    if (want('R')) partR();
    // C2: if (want('S')) partS();  if (want('P')) partP();
    // C3: if (want('L')) partL();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
```

- [ ] **Step 3: run Part R, see it fail**

`npx tsx scripts/protocol-test.ts R` -> `R: rules/knowledge-graph.md exists` fails.

- [ ] **Step 4: write `rules/knowledge-graph.md`** (exactly this text, final newline included; wt 3A.2 v1 plus the PR paragraph, decision 9)

```markdown
# Knowledge Graph protocol (kg protocol v1)

Applies only when the `mcp__knowledge-graph__*` tools are present in this session; otherwise ignore this file.
If several copies of this file are loaded (nested projects), follow the one nearest the working folder.

This project has a knowledge graph (MCP server `knowledge-graph`, CLI `kg`). Use it at these moments.
"(hook)" marks what a hook enforces or does for you; the rest is yours.

| Moment | Do | Call |
|---|---|---|
| Start of a task | anchor on the task's bead (create one only if the user wants it tracked) | `state_set_context {focus, current_issue}`, `issue_create` |
| | no goal yet: make the `goal_set` call the anchor prints (hook); a subagent never sets the goal | `goal_set {goal, done_criteria, issue_ref}` |
| | after a break, catch up | `state_resume` |
| Before an edit (hook) | look up what the KG knows about the area | `knowledge_query` or `kg query '<topic>'` |
| While working | a design decision you committed to | `decision_record` |
| | a coding gotcha you hit and solved | `life_store` (tag `life:*`) |
| | a business rule the user confirmed (ask before storing an inference) | `knowledge_store` |
| | a plan finalized | `state_save_plan {source_path}` |
| | a screenshot that proves something about the bead | `attachment_add {source, issue_ref}` |
| | every commit made for a bead (this also links its files to the bead) | trailer `Refs: <bead ref>` |
| Finishing a unit | the bead is done: close it (hook ends its goal), confirm the rules that held | `issue_close`, `knowledge_validate` |
| | a goal with no bead is done | `goal_clear {reason}` |
| End of session or long pause | where you are and the next step | `state_set_context {focus, next_step}` |

Load a skill at its moment:
- `kg-storing`: before `knowledge_store` or `decision_record`.
- `kg-exploring`: before acting on lookup results you must judge (trust, lifecycle, domains).
- `kg-life-knowledge`: before `life_store` or `life_feedback`.
- `kg-lifecycle`: before `knowledge_validate` or `knowledge_promote`.
- `kg-session-state`: for `state_*` calls beyond this table.
- `kg-beads`: before creating, linking or closing a bead.
- `kg-troubleshooting`: when a KG tool fails or a KG hook blocks you.
- `knowledge-graph-guide`: when no row above fits.

Only if `.knowledge-graph/settings.json` has a `pr` section: a ready MR/PR needs the PR packet; `kg pr status` at the start, `kg pr gate` before opening (hook); load `kg-pr-flow`.
```

- [ ] **Step 5: write `artifacts.json`** (the content entries of wt 3A.4; C3 adds `previous`)

```json
{
  "artifacts": [
    { "kind": "rule", "source": "rules/knowledge-graph.md", "target": ".claude/rules/knowledge-graph.md" },
    { "kind": "skill", "source": "skills/knowledge-graph-guide/SKILL.md", "target": ".claude/skills/knowledge-graph-guide/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-storing/SKILL.md", "target": ".claude/skills/kg-storing/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-exploring/SKILL.md", "target": ".claude/skills/kg-exploring/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-lifecycle/SKILL.md", "target": ".claude/skills/kg-lifecycle/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-life-knowledge/SKILL.md", "target": ".claude/skills/kg-life-knowledge/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-session-state/SKILL.md", "target": ".claude/skills/kg-session-state/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-beads/SKILL.md", "target": ".claude/skills/kg-beads/SKILL.md" },
    { "kind": "skill", "source": "skills/kg-troubleshooting/SKILL.md", "target": ".claude/skills/kg-troubleshooting/SKILL.md" },
    { "kind": "hooks", "source": "scripts/setup-hooks.sh", "target": ".claude/hooks/" }
  ]
}
```

- [ ] **Step 6: run Part R**

`npx tsx scripts/protocol-test.ts R` -> `0 failed`. (If `R: the rule has at most 3,000 characters` fails, the text was changed: restore it from step 4.)

- [ ] **Step 7: marker**

`touch /tmp/kg-tr4/C1.done` (B2's done check waits for `artifacts.json`).

---

## Task C2: the 8 skills (descriptions by moment, bodies that hold them), Parts S and P

**Files:**
- Modify: `skills/{knowledge-graph-guide,kg-storing,kg-exploring,kg-lifecycle,kg-life-knowledge,kg-session-state,kg-beads,kg-troubleshooting}/SKILL.md`
- Modify: `scripts/protocol-test.ts` (Parts S and P)

`skills/kg-pr-flow/SKILL.md` is not touched (decision 8).

- [ ] **Step 1: consult**

`kg query "skill descriptions session-state goal anchor troubleshooting envelope codes"` (unpiped).

- [ ] **Step 2: write Parts S and P**

```ts
function partS(): void {
  console.error('\n[Part S] the 8 KG skills');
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
  assert(guide.body.includes('goal_set') && guide.body.includes('goal_clear') && /\b47 MCP tools\b/.test(guide.body), 'S: the guide has goal_set, goal_clear and the tool count (WT-9)');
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
    let ctx = prime('startup');
    assert(ctx.includes('READ (before editing)') && ctx.includes('KG rules (short)') && ctx.includes('KG protocol rule missing: run kg init, then commit .claude/'),
      'P: without the rule: today\'s static text plus the missing-rule line (wt 11.13)', ctx.slice(0, 400));
    assert(!ctx.includes('.claude/skills/knowledge-graph/'), 'P: prime names no nested skill path');
    mkdirSync(join(proj, '.claude', 'rules'), { recursive: true });
    cpSync(RULE, join(proj, '.claude', 'rules', 'knowledge-graph.md'));
    ctx = prime('startup');
    assert(ctx.includes('# Knowledge Graph active (protocol: .claude/rules/knowledge-graph.md)'), 'P: with the rule: one startup header line', ctx.slice(0, 300));
    assert(!['READ (before editing)', 'ANCHOR (when', 'CAPTURE (when', 'KG rules (short)', 'KG protocol rule missing'].some((s) => ctx.includes(s)), 'P: with the rule: no static header lines, no short rules block (wt 3A.1)', ctx.slice(0, 600));
    ctx = prime('compact');
    assert(!ctx.includes('MANDATORY: Context was compacted') && ctx.includes('context compacted'), 'P: compact with the rule: one line, no checklist');
    ctx = prime('resume');
    assert(!ctx.includes('RE-ANCHOR') && ctx.includes('session resumed'), 'P: resume with the rule: one line, no re-anchor advice');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
```

Enable the C2 line in `main`.

- [ ] **Step 3: run Part S, see it fail**

`npx tsx scripts/protocol-test.ts S` -> fails (descriptions start with "Track ...", "Search ...", ...).

- [ ] **Step 4: new descriptions** (wt 3A.3; replace only the `description:` line of each frontmatter, keep it in double quotes)

| Skill | `description:` |
|---|---|
| `knowledge-graph-guide` | `"Use when a KG situation is not in the protocol rule's table, or when choosing between two KG tools. Gives the map of every KG tool and which content goes where."` |
| `kg-storing` | `"Use when about to call knowledge_store or decision_record, or right after the user confirms a rule you inferred. Gives the category, source and interview rules the store hooks check."` |
| `kg-exploring` | `"Use when about to act on KG lookup results: before editing a domain with stored rules, after compaction, when results disagree. Gives trust order, lifecycle and filters."` |
| `kg-life-knowledge` | `"Use when a fix took several attempts, a tool surprised you, or a review finding names a gap; before life_store or life_feedback. Gives tags, scoring and when a learning becomes a skill."` |
| `kg-lifecycle` | `"Use when about to call knowledge_validate or knowledge_promote, or when evidence confirms or contradicts a stored chunk. Gives the state machine and the evidence each step needs."` |
| `kg-session-state` | `"Use when starting, pivoting, pausing or finishing work, or when a plan is finalized. Gives the state_* call for each moment: anchor, goal, plan snapshot, tasks, hand-over note."` |
| `kg-beads` | `"Use when about to call issue_create, issue_link or issue_close, or to anchor on a bead. Gives refs, blocked_by, the closed loop and what closing triggers. Also when the user asks what to work on next."` (index decision 21: the spec's row starts with "Use before", against its own rule 1) |
| `kg-troubleshooting` | `"Use when a knowledge-graph tool returns an error or a KG hook blocks a tool call. Gives cause and fix per error class."` |

- [ ] **Step 5: bodies hold what the descriptions promise (WT-9)**

`kg-session-state` (`skills/kg-session-state/SKILL.md`):
1. Replace the line `**At boundaries (before a long pause / compaction):** \`state_checkpoint\` folds everything into a resume packet.` with:

```markdown
**At boundaries (before a long pause / compaction / end of session):** write the hand-over note: `state_set_context {focus, next_step}`. `state_checkpoint` returns a read-only snapshot and persists nothing; the next session reads the context trail, the tasks and the plans back with `state_resume`.

## Anchor and goal (start of a task)

1. Anchor on the task's bead: `state_set_context {focus, current_issue: <ref>}`. Every decision, learning and chunk you write afterwards links back to that bead.
2. With no goal yet, the anchor hook prints a ready `goal_set {goal, done_criteria, issue_ref}` call built from the bead: make it, without asking. It is stored as "set by agent, unverified".
3. Only the lead (root) session sets, replaces or clears the goal; a subagent's or teammate's `goal_set` / `goal_clear` is refused with a line naming the lead.
4. Closing the bead (`issue_close`) ends its goal by itself. A goal with no bead ends with `goal_clear {reason}`.
5. Anchoring another bead never ends the goal: it prints a mismatch line; then `goal_clear` or `goal_set` for the new bead.
```

2. In the "Autonomous capture rules" table replace the row `| Before a long pause, before compaction, or when wrapping up | \`state_checkpoint\` |` with `| Before a long pause, before compaction, or when wrapping up | \`state_set_context\` {focus, next_step} |` and add a row right after the first one: `| You start a task on a bead | \`state_set_context\` {focus, current_issue}; then the printed \`goal_set\` call |`.

`knowledge-graph-guide` (`skills/knowledge-graph-guide/SKILL.md`):
1. Under `## Tool Quick Reference` add as its first line: `The server exposes 47 MCP tools; the tables below list the ones a session uses. The protocol rule \`.claude/rules/knowledge-graph.md\` says when to use each.`
2. In the `Session-State Tools` table add two rows after the `state_set_context` row:

```markdown
| `goal_set` | This session's goal (north star); pass `issue_ref` and closing that bead ends it; lead session only; stored as "set by agent, unverified" |
| `goal_clear` | End this session's goal with a reason (archived); lead session only |
```

3. In the same table change the `state_checkpoint` row's purpose to `Read-only snapshot (persists nothing) / project-scoped "catch me up"`.

`kg-troubleshooting` (`skills/kg-troubleshooting/SKILL.md`): add before `## Health Check`:

```markdown
## Error codes (every KG tool answers `{ok:false, error:{code, retryable, hint}}`)

| `code` | Retry? | Fix |
|---|---|---|
| `daemon_unreachable` | yes | The daemon died or is restarting; the client already retried once. Retry; if it repeats, `kg doctor`, then `kg serve` |
| `version_conflict` | yes | Someone changed it first (`expected_version`): read it again, then retry with the new version |
| `ollama_failed` | yes | Embedding backend down: `ollama serve`, `ollama pull bge-m3` (after a brew upgrade: `brew services restart ollama`) |
| `not_found` | no | The id or ref does not exist: check it with `knowledge_list` / `issue_list` |
| `validation` | no | A wrong or missing argument, or a guard (reason, evidence, layer): read the message, fix the call |
| `internal` | no | Unexpected: do not retry blindly; read `.knowledge-graph/logs/daemon.log` |

An error whose text is not this envelope comes from the parameter schema: fix the parameter types.
```

`kg-exploring` (`skills/kg-exploring/SKILL.md`): add after the `## Trust Assessment` table:

```markdown
## When results disagree

1. Prefer the higher lifecycle (canonical > promoted > validated > active > hypothesis), then the higher effective confidence, then the newer one.
2. Still unclear: ask the user which holds; do not pick silently.
3. Then record it: `knowledge_validate` with `action: refute` and evidence on the wrong one, `action: confirm` on the right one.
```

`kg-storing` (`skills/kg-storing/SKILL.md`): its body names neither tool its new description names (checked at `2cffd32`). Add after workflow step 4:

```markdown
5. Store it with `knowledge_store` (a business rule, fact or workflow). A design decision you committed to goes to `decision_record` instead: it is your own decision, so no interview, and it links to the anchored bead.
```

The other three skills (`kg-lifecycle`, `kg-life-knowledge`, `kg-beads`) change only their description (their bodies already name every tool the new descriptions name, checked at `2cffd32`); if Part S still reports a missing tool, add one sentence naming it where it fits.

- [ ] **Step 6: run Part S; Part P waits for B4**

`npx tsx scripts/protocol-test.ts S` -> `0 failed`; `npx tsx scripts/protocol-test.ts R` -> still `0 failed`. Part P fails until B4 lands (lane cli makes it green); note its failure in the report, do not wait for it.

- [ ] **Step 7: marker**

`touch /tmp/kg-tr4/C2.done` (B4 waits for it).

---

## Task C3: the `previous` hashes, the reader check (Part L)

**Files:**
- Modify: `artifacts.json` (a `previous` list on each skill entry)
- Modify: `scripts/protocol-test.ts` (Part L)

- [ ] **Step 1: consult and wait**

`kg query "legacy skill versions previous hashes"` (unpiped). `until [ -f /tmp/kg-tr4/A1.done ]; do sleep 30; done`.

- [ ] **Step 2: write Part L**

```ts
async function partL(): Promise<void> {
  console.error('\n[Part L] the reader accepts artifacts.json; previous holds only earlier versions');
  const A = await import('../src/artifacts.js');
  let list: { kind: string; source: string; previous?: string[] }[] = [];
  try { list = A.readArtifactList(ROOT); assert(true, 'L: readArtifactList accepts the shipped artifacts.json'); }
  catch (e) { assert(false, 'L: readArtifactList accepts the shipped artifacts.json', (e as Error).message); }
  for (const e of list.filter((x) => x.kind === 'skill')) {
    const current = sha12(readFileSync(join(ROOT, e.source), 'utf-8'));
    assert(Array.isArray(e.previous) && e.previous.length > 0, `L: ${e.source} lists its earlier versions (decision 7)`);
    assert(!(e.previous ?? []).includes(current), `L: ${e.source}: previous does not hold the current version`);
  }
  assert(/^[0-9a-f]{16}$/.test(A.artifactsHash(ROOT)), 'L: artifactsHash computes over the shipped set');
}
```

`main` becomes `async`, its C3 line `if (want('L')) await partL();`, and the last line `main();` stays (an unhandled rejection is impossible: the body is in try/catch).

- [ ] **Step 3: run, see it fail**

`npx tsx scripts/protocol-test.ts L` -> fails (`lists its earlier versions`).

- [ ] **Step 4: compute the hashes from git history and add them**

Run from the repository root (reads committed revisions only; the W0 text of C2 is uncommitted, so it is not in the list):

```bash
for s in knowledge-graph-guide kg-storing kg-exploring kg-lifecycle kg-life-knowledge kg-session-state kg-beads kg-troubleshooting; do
  printf '%s:' "$s"
  for c in $(git log --format=%H -- "skills/$s/SKILL.md"); do git show "$c:./skills/$s/SKILL.md" | shasum -a 256 | cut -c1-12; done | sort -u | tr '\n' ' '
  echo
done
```

For each skill entry in `artifacts.json` add `"previous": [ ... ]` with that skill's hashes in the printed order (for example `{ "kind": "skill", "source": "skills/kg-beads/SKILL.md", "target": ".claude/skills/kg-beads/SKILL.md", "previous": ["<12 hex>", "<12 hex>", "<12 hex>"] }`). Expected counts at `2cffd32`: knowledge-graph-guide 9, kg-session-state 3, kg-beads 3, the other five 1 each (fewer only if two revisions had identical content).

- [ ] **Step 5: run all of Part R, S, L**

`npx tsx scripts/protocol-test.ts R`, `S`, `L` -> each `0 failed`. Read-only cross-check against upcoz-mobile (decision 7 rests on it): every one of its 8 nested copies matches a listed hash:

```bash
UP=/Users/kiet.phi/Documents/AC_Project/upcoz-mobile
for s in knowledge-graph-guide kg-storing kg-exploring kg-lifecycle kg-life-knowledge kg-session-state kg-beads kg-troubleshooting; do
  h=$(shasum -a 256 "$UP/.claude/skills/knowledge-graph/$s/SKILL.md" | cut -c1-12)
  grep -q "\"$h\"" artifacts.json && echo "$s listed" || echo "$s NOT LISTED ($h)"
done
```

Expected: 8 `listed`. A `NOT LISTED` line is reported to the lead (that copy would be kept as `kept legacy`), not fixed by hand.

- [ ] **Step 6: marker**

`touch /tmp/kg-tr4/C3.done`. From now on the artifact freeze of the index applies (A3 computes `ARTIFACTS_HASH`).

---

## Task C4: the upcoz-mobile check on a `/tmp` clone (never the original)

**Files:** none in the repository. Output: `/tmp/kg-tr4/clone-check.log`.

- [ ] **Step 1: wait**

`until [ -f /tmp/kg-tr4/B5.done ]; do sleep 30; done` (everything built and green). Locked build once more (`dist/` must hold A3's constant).

- [ ] **Step 2: run the check**

Every command below reads the original upcoz-mobile only (`git clone --local`, `cp` FROM it, `git status`); every write goes to `/tmp/kg-tr4/`.

```bash
set -u
REPO=/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph
UP=/Users/kiet.phi/Documents/AC_Project/upcoz-mobile
C=/tmp/kg-tr4/upcoz-clone
L=/tmp/kg-tr4/clone-check.log
: > "$L"
git -C "$UP" status --short > /tmp/kg-tr4/up-status-before.txt
rm -rf "$C" /tmp/kg-tr4/clone-home /tmp/kg-tr4/clone-sessions
mkdir -p /tmp/kg-tr4/clone-home /tmp/kg-tr4/clone-sessions
git clone -q --local "$UP" "$C"
[ -f "$UP/.claude/settings.local.json" ] && cp "$UP/.claude/settings.local.json" "$C/.claude/settings.local.json"   # a read of the original
KG() { (cd "$C" && env -u CLAUDE_PROJECT_DIR -u CLAUDE_CODE_SESSION_ID -u KG_ARTIFACTS_DIR HOME=/tmp/kg-tr4/clone-home KG_SESSIONS_DIR=/tmp/kg-tr4/clone-sessions OLLAMA_URL=http://127.0.0.1:9 node "$REPO/dist/cli.js" "$@"); }
echo "== kg init (1)" >> "$L"; KG init >> "$L" 2>&1; echo "init1 exit=$?" >> "$L"
echo "== kg doctor" >> "$L"; KG doctor >> "$L" 2>&1; echo "doctor exit=$? (1 is expected: the Ollama check fails on the closed port)" >> "$L"
echo "== local KG registrations left" >> "$L"
jq '[.hooks // {} | .[]? | .[]? | .hooks[]? | .command // "" | select(test("^kg\\s") or contains(".claude/hooks/kg-"))] | length' "$C/.claude/settings.local.json" >> "$L"
echo "== git status after init 1" >> "$L"; git -C "$C" status --short > /tmp/kg-tr4/clone-status-1.txt; cat /tmp/kg-tr4/clone-status-1.txt >> "$L"
echo "== kg init (2)" >> "$L"; KG init >> "$L" 2>&1; echo "init2 exit=$?" >> "$L"
git -C "$C" status --short > /tmp/kg-tr4/clone-status-2.txt
cmp -s /tmp/kg-tr4/clone-status-1.txt /tmp/kg-tr4/clone-status-2.txt && echo "init2 changed no tracked state" >> "$L" || echo "init2 CHANGED the tree" >> "$L"
git -C "$UP" status --short > /tmp/kg-tr4/up-status-after.txt
cmp -s /tmp/kg-tr4/up-status-before.txt /tmp/kg-tr4/up-status-after.txt && echo "upcoz-mobile untouched" >> "$L" || echo "upcoz-mobile STATUS CHANGED" >> "$L"
```

- [ ] **Step 3: the checklist (tick each from the log)**

- [ ] `init1 exit=0`; the log holds `added .claude/rules/knowledge-graph.md` and 8 `added .claude/skills/<name>/SKILL.md`
- [ ] 8 `removed legacy .claude/skills/knowledge-graph/<name>/SKILL.md` (decision 7; any `kept legacy` line is reported)
- [ ] `not managed: .claude/skills/knowledge-graph/SKILL.md (a hand-written hub ...)`, `not managed: .claude/hooks/kg-safe-prime.sh`, `not managed: .claude/hooks/kg-safe-context.sh`
- [ ] `moved N KG registration(s) out of .claude/settings.local.json (backup ...)`, and the `local KG registrations left` count is `0`
- [ ] the hook lines are `updated`/`added`/`unchanged`, none `kept: locally modified` (decision 6: unrecorded hooks are stale, not modified)
- [ ] the manifest line `.knowledge-graph/sync/manifest.json is tracked by git, ... git rm --cached ...` (R7)
- [ ] doctor: `Rule: ok`, `Skills: 8/8 installed`, `Hooks: N/N scripts installed`, `Hook registrations: ok, shared`
- [ ] `init2 exit=0`, no `added`/`updated`/`moved` line in the second run, `init2 changed no tracked state`
- [ ] `upcoz-mobile untouched`

- [ ] **Step 4: marker**

`touch /tmp/kg-tr4/C4.done`. Leave `/tmp/kg-tr4/upcoz-clone` for the lead to read; it is deleted by the lead after the final verification.

---

## Task C5: docs, spec amendments, architecture owners

**Files:** `CLAUDE.md`, `docs/*.md`, `docs/architect/M09-hooks-goal-and-sessions/module.yaml`, the two specs' amendment paragraphs.

- [ ] **Step 1: lock and consult**

`until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done`. `kg query "CLAUDE.md docs kg init setup-hooks setup-skills doctor"` (unpiped). Load the `sync-docs` skill (`.claude/skills/sync-docs/SKILL.md`) and follow it with this change list.

- [ ] **Step 2: the change list for `sync-docs`**

1. `CLAUDE.md`, CLI table: `init [--force] [--overwrite]` (creates or catches up; installs the rule, the 8 flat skills, the hooks and their shared registrations; `installed.json`; refuses `$HOME` without `--force`; R9 refusal), `setup-hooks [--local]` (shared `.claude/settings.json` by default, KG registrations moved out of the local file; `--local` = the script into `.claude/settings.local.json`), `setup-skills` (flat `.claude/skills/<name>/SKILL.md`, legacy nested copies removed when they equal a shipped version), `remove-hooks` (both settings files, `kg-run.sh`), `doctor` (ok / stale / modified / missing per artifact, `Hook registrations`, `note:` lines). CLI options table: `--overwrite`, `--local`, `--force` (nested or `$HOME`).
2. `CLAUDE.md`, Project System: `.knowledge-graph/installed.json` (committed: per target, the 12-hex version installed); the artifact list `artifacts.json` in the package root (`KG_ARTIFACTS_DIR` for tests); the committed `.claude/settings.json`, `.claude/hooks/kg-*.sh` with `kg-run.sh`, `.claude/rules/knowledge-graph.md`, `.claude/skills/<the 8>/`; `ARTIFACTS_HASH` beside `KG_FORMAT` in `src/version.ts` (raise both when an artifact changes).
3. `CLAUDE.md`, Testing: `npx tsx scripts/artifacts-test.ts` (source, temp folders, bash + jq), `npx tsx scripts/team-onboarding-test.ts` (needs `npm run build`; parts H, A, F, C, E1, B, E2), `npx tsx scripts/protocol-test.ts` (R, S, L source; P needs `npm run build`).
4. `CLAUDE.md`, Key Files: `src/artifacts.ts`, `artifacts.json`, `rules/knowledge-graph.md`, the three test scripts.
5. `CLAUDE.md`: every sentence that says the skills install at `.claude/skills/knowledge-graph/...` or that prime injects static rules: the flat layout, and prime's one-line headers when the rule is installed (with the missing-rule line otherwise).
6. `docs/mcp-server.md` (CLI section) and any `docs/*.md` the `sync-docs` doc map names for CLI commands and hooks: the same facts.
7. `docs/architect/M09-hooks-goal-and-sessions/module.yaml` `owns:` add `"src/artifacts.ts"`, `"artifacts.json"`, `"rules/knowledge-graph.md"`. Run `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` -> 0 errors.
8. Spec amendments, one paragraph each, in the style of the TR2/TR3 ones:
   - `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md`, at the end of 7.1: `**Amended by the sub-project 4 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr4.md, decisions 1-21).** The artifact list and sources are read from the running build's package root, not from copies under ~/.knowledge-graph (decision 1); KG_FORMAT stays 1 and ARTIFACTS_HASH is introduced at 1 (decision 2); the TypeScript installer runs setup-hooks.sh in a temp folder and writes the shared registrations itself, --local runs the script as before (decision 3); an unrecorded target that differs is stale for hooks and registrations, modified for the rule and skills (decision 6); a legacy nested copy is removed when it equals the shipped version or an earlier shipped one listed in previous (decision 7; all 8 upcoz-mobile copies are such versions); kg-pr-flow stays with kg pr setup (decision 8); kg init refuses $HOME without --force (decision 10).`
   - `docs/superpowers/specs/2026-12-09-kg-workflow-tools-design.md`, at the end of 3A.2: `**Amended by the TR4 plan (decision 9).** The PR paragraph ships in v1, because PR sub-project 5 landed before W0.` At the end of 3A.3: `**Amended by the TR4 plan (decision 8).** kg-pr-flow stays installed by kg pr setup (adopted projects only), not by the installer.`

- [ ] **Step 3: verify and unlock**

`python3 -c "import json; json.load(open('artifacts.json')); print('ok')"`; `npx tsx scripts/protocol-test.ts R` -> `0 failed` (docs never touch the rule). `rmdir /tmp/kg-docs.lock`.

- [ ] **Step 4: marker and report**

`touch /tmp/kg-tr4/C5.done`. The final report names the docs changed, the archdocs result, and any C4 checklist item that did not tick.
