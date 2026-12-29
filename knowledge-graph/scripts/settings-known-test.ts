#!/usr/bin/env npx tsx
/**
 * F7 (a setting this kg does not know) and F8 (a value of the wrong kind): said on read, refused by `kg settings set` (bead knowle-eq0modt).
 * Temp folders and its own user file; the command part starts kg from source in one fixture project. No daemon, no model.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { flatten, loadSettings, type LoadOptions } from '../src/pr/settings.js';
import { setSetting, unsetSetting } from '../src/pr/settings-write.js';
import { PR_DEFAULTS } from '../src/pr/config.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';
import { getSetting } from '../src/pr/settings.js';
import { coverageOn } from '../src/pr/module-coverage.js';
import { hookDecision } from '../src/pr/gate.js';
import { primeBlock } from '../src/pr/status.js';
import { makeGoodPacketCopy, TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { hasRule } from './fixtures/rule-id.js';

// loaded at run time: on code without the table the run ends with failed lines, not with an import error
const SETTING_KINDS: ReadonlyMap<string, unknown> = (await import('../src/pr/known-settings.js').catch(() => null))?.SETTING_KINDS ?? new Map();

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-known-')));
const kg = join(tmp, 'p', '.knowledge-graph');
mkdirSync(kg, { recursive: true });
const userFile = join(tmp, 'knowledge.json');
const shared = join(kg, 'settings.json');
const load = (o: unknown, more: Partial<LoadOptions> = {}) => { writeFileSync(shared, JSON.stringify(o)); return loadSettings({ projectRoot: join(tmp, 'p'), userFile, env: {}, ...more }); };
const lines = (o: unknown, more: Partial<LoadOptions> = {}): string[] => load(o, more).findings.map(f => f.message);
const F = '.knowledge-graph/settings.json';
try {
  const typo = load({ pr: { code_validator: { requird: true } } });
  assert(typo.findings.length === 1 && !typo.findings[0].fatal && typo.findings[0].message === `F7 ${F}: pr.code_validator.requird is not a setting this kg knows; closest: pr.code_validator.required | fix: correct or remove it, or update kg if a newer kg wrote it`, 'F7 names the file, the key and the closest one, and stops nothing', JSON.stringify(typo.findings));
  for (const [o, want] of [
    [{ pr: { code_validator: { required: 'true' } } }, 'pr.code_validator.required must be true or false, not "true"'],
    [{ pr: { gate: { accepted_status: 'pass' } } }, 'pr.gate.accepted_status must be a list of texts, not "pass"'],
    [{ pr: { epic_reviewer: { timeout_seconds: 'ten' } } }, 'pr.epic_reviewer.timeout_seconds must be a number above 0, not "ten"'],
    [{ modules: { coverage: 'yes' } }, 'modules.coverage must be "on" or "off", not "yes"'],
    [{ links: { sweep_files: '5' } }, 'links.sweep_files must be a number, not "5"'],
    [{ pr: { gate: { require_validation: 'true' } } }, 'pr.gate.require_validation must be true or false, not "true"'],
    [{ pr: 'x' }, 'pr must be a group of settings, not "x"'],
  ] as Array<[unknown, string]>) assert(lines(o).some(l => l.startsWith(`F8 ${F}: ${want} | fix: `)), `F8: ${want}`, lines(o).join(' / '));
  assert(lines({ link: { x: 1 } }).join().startsWith(`F7 ${F}: "link" is not a group of settings this kg knows (pr, agents, links, modules)`), 'F7: an unknown group');
  writeFileSync(userFile, JSON.stringify({ ollama: { url: 'x' }, modules: { pre_edit: false } }));
  assert(lines({}).join().startsWith('F8 ~/.knowledge-graph/knowledge.json: modules.pre_edit') && lines({}).length === 1, 'the user file: its other config is no unknown group', lines({}).join(' / '));
  writeFileSync(userFile, '{}');
  assert(lines({}, { env: { KG_SETTINGS: '{"pr":{"remot":"x"}}' } }).join().startsWith('F7 KG_SETTINGS: pr.remot '), 'F7 in KG_SETTINGS');
  assert(lines({ pr: { version: 1, hotfix: { a: [] }, handover: { dir: 'x' }, gate: { modes: {} }, validator: { max_diff_bytes: 1 }, runners: { mine: { a: 1 } }, approvals: { epic: 'agent' } } }).length === 0, 'retired names, own runner names and good values: no line');
  const secret = lines({ pr: { remote: { t: 'sk-abc' }, api_token: 'sk-abc' } }).join('\n');
  assert(secret.includes('F3') && !secret.includes('sk-abc'), 'no line prints a secret', secret);

  console.error('\n📋 edges of the two rules');
  const only = (o: unknown, ...want: string[]): boolean => { const l = lines(o); return l.length === want.length && want.every((w, i) => l[i].startsWith(w)); };
  assert(only({ ollama: { a: 1 } }, `F7 ${F}: "ollama" is not a group`), 'E-1: an unknown group of a project file gives one finding, none for what it holds', lines({ ollama: { a: 1 } }).join(' / '));
  assert(only({ pr: { colour: 'red' } }, `F7 ${F}: pr.colour is not a setting this kg knows | fix: `), 'E-2: a setting of a newer kg has no closest name', lines({ pr: { colour: 'red' } }).join(' / '));
  assert(only({ pr: 'x' }, `F8 ${F}: pr must be`) && load({ pr: 'x' }).adopted === false, 'E-3: pr that is no group: F8, and the project is not adopted');
  assert(only({ links: ['a'] }, `F8 ${F}: links must be a group of settings, not a list`), 'E-3: links that is a list', lines({ links: ['a'] }).join(' / '));
  const flatApprovals = load({ pr: { approvals: 'owner' } });
  assert(only({ pr: { approvals: 'owner' } }, `F8 ${F}: pr.approvals must be`) && getSetting(flatApprovals, 'pr.approvals.epic') === 'owner', 'E-3: approvals that is no group: F8 only, the built-in points hold', flatApprovals.findings.map(f => f.message).join(' / '));
  assert(load({ pr: { approvals: { epic: 'x', epik: 'owner' } } }).findings.every(f => f.rule === 'F6') && load({ pr: { approvals: { epic: 'x', epik: 'owner' } } }).findings.length > 0, 'E-5: inside approvals only F6, as before');
  const old = lines({ pr: { gate: { require_validation: 'true' } } });
  assert(old.some(l => l.startsWith('F5 ')) && old.some(l => l.startsWith(`F8 ${F}: pr.gate.require_validation `)), 'E-4: an old name keeps F5 and gets F8 under the old name', old.join(' / '));
  assert(lines({ agents: { launchers: { mine: ['x'] } }, pr: { runners: { mine: { anything: { deep: 1 } } } } }, {}).every(l => l.startsWith('F1 ')), 'E-6: nothing below runners and launchers is looked into', lines({ agents: { launchers: { mine: ['x'] } } }).join(' / '));
  const token = load({ pr: { api_token: 'sk-abc' } }).findings;
  assert(token.length === 1 && token[0].rule === 'F3', 'E-7: a key F3 refuses gets F3 only', JSON.stringify(token));
  const inner = lines({ pr: { remote: { api_token: 'sk-abc' } } }).join('\n');
  assert(inner.includes('F3') && inner.includes('pr.remote must be a text that is not empty, not a group') && !inner.includes('sk-abc'), 'E-7: a group with a secret: F3 for the inner key, F8 says `a group`', inner);
  const asText = load({ pr: { epic_reviewer: { timeout_seconds: '1200' } }, modules: { coverage: 'yes' } });
  assert(asText.findings.length === 2 && getSetting(asText, 'pr.epic_reviewer.timeout_seconds') === '1200' && coverageOn(asText) === false, 'E-8: the values stay; coverage "yes" reads as off', asText.findings.map(f => f.message).join(' / '));
  assert(only({ pr: { note: 1 } }, `F7 ${F}: pr.note is not a setting this kg knows | fix: `), 'E-9: a short name two letters away has no closest name', lines({ pr: { note: 1 } }).join(' / '));
  assert(only({ pr: { constructor: 1 }, constructor: 1 }, `F7 ${F}: pr.constructor is not`, `F7 ${F}: "constructor" is not`), 'E-10: a setting named constructor', lines({ pr: { constructor: 1 }, constructor: 1 }).join(' / '));
  assert(only({ pr: { hosts: { github: ['a', 5] } } }, `F8 ${F}: pr.hosts.github must be a list of texts, not a list with other values | fix: `), 'E-14: a list with other values', lines({ pr: { hosts: { github: ['a', 5] } } }).join(' / '));
  assert(lines({ pr: { enabled: 'a'.repeat(100) } }).join().includes(`not "${'a'.repeat(56)}... | fix: `), 'R-3: a long value is cut after 60 characters', lines({ pr: { enabled: 'a'.repeat(100) } }).join());
  assert(only({ pr: { validator: { timeout_seconds: 'x' } } }, 'F5 ', `F8 ${F}: pr.validator.timeout_seconds must be a number above 0`) || lines({ pr: { validator: { timeout_seconds: 'x' } } }).some(l => l.startsWith(`F8 ${F}: pr.validator.timeout_seconds must be a number above 0`)), 'R-2: an old name takes the kind of its new name', lines({ pr: { validator: { timeout_seconds: 'x' } } }).join(' / '));
  assert(lines({ pr: { target: 'x' } }).join().includes('closest: pr.target_branch |'), 'R-4: a name that begins with the written one wins', lines({ pr: { target: 'x' } }).join());
  assert(lines({ pr: { epic_reviewer: { m: 'x' } } }).join().includes('closest: pr.epic_reviewer.model |'), 'R-4: of two equal names the first in the table', lines({ pr: { epic_reviewer: { m: 'x' } } }).join());
  const hidden = lines({ pr: { gate: { accepted_status: { a: 'hiddenword' } } } }).join();
  assert(hidden.includes('not a group') && !hidden.includes('hiddenword'), 'R-5: no line holds the content of a group', hidden);

  for (const o of [{ pr: { gate: { mode: 1 } } }, { pr: { hotfx: 1 } }, { pr: { step: 1 } }]) assert(lines(o).length === 1 && !lines(o)[0].includes('closest'), `E-15: a retired name is never suggested ${JSON.stringify(o)}`, lines(o).join(' / '));
  assert(lines({ modules: { pre_edit: 'x' } }).join().includes('modules.pre_edit must be "off" or "card" or "warn", not "x"'), 'R-3: fixed words are listed', lines({ modules: { pre_edit: 'x' } }).join());

  console.error('\n📋 nothing else changes (R-7)');
  writeFileSync(userFile, JSON.stringify({ agents: { launchers: { mine: ['x'] } } }));
  const clean = load({ pr: { evidence: { tail_lines: 7 } } });
  const dirty = load({ pr: { evidence: { tail_lines: 7 }, colour: 'x' } });
  const without = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'pr.colour'));
  writeFileSync(userFile, '{}');
  const values = (s: ReturnType<typeof load>) => JSON.stringify(without(Object.fromEntries(flatten(s.values))));
  assert(values(clean) !== '{}' && Object.keys(clean.layerOf).length > 0 && clean.overrides.length > 0, 'R-7: there are values, layers and an override to compare', JSON.stringify(clean.overrides));
  assert(dirty.findings.length === clean.findings.length + 1 && values(dirty) === values(clean) && JSON.stringify(without(dirty.layerOf)) === JSON.stringify(clean.layerOf) && JSON.stringify(dirty.overrides) === JSON.stringify(clean.overrides), 'R-7: the values, the layers and the overrides are the same beside the finding');

  // the values kg uses stay what they were
  assert(load({ pr: { evidence: { tail_lines: '7' } } }).values.pr !== undefined && (load({ pr: { evidence: { tail_lines: '7' } } }).values as any).pr.evidence.tail_lines === '7', 'a value of the wrong kind stays the value it was');

  // set
  const set = (key: string, value: unknown): string => { try { setSetting({ projectRoot: join(tmp, 'p'), userFile, env: {}, layer: 'shared', key }, value); return ''; } catch (e) { return (e as Error).message; } };
  writeFileSync(shared, JSON.stringify({ pr: { remot: 'x' } }));
  const before = readFileSync(shared, 'utf-8');
  assert(set('pr.code_validator.requird', true).startsWith('F7 ') && set('modules.coverage', 'yes').startsWith('F8 ') && set('modules.import_graph', { pth: 'x' }).startsWith('F7 ') && readFileSync(shared, 'utf-8') === before, 'set refuses an unknown name and a wrong kind and writes nothing');
  assert(set('modules.coverage', 'on') === '', 'a mistake already in the file does not stop another key');
  writeFileSync(shared, JSON.stringify({ modules: { coverage: 'yes' }, pr: { colour: {} } }));
  const held = readFileSync(shared, 'utf-8');
  assert(set('modules.coverage', 'no').startsWith('F8 ') && set('modules.coverage', 'yes').startsWith('F8 ') && set('pr.colour.shade', 1).startsWith('F7 ') && readFileSync(shared, 'utf-8') === held, 'E-16: a key that was wrong before takes no other wrong value, nor the same one', `${set('modules.coverage', 'no')} / ${set('modules.coverage', 'yes')} / ${set('pr.colour.shade', 1)}`);

  const localFile = join(kg, 'settings.local.json');
  writeFileSync(shared, '{}');
  writeFileSync(localFile, JSON.stringify({ modules: { coverage: 'yes' } }));
  assert(set('modules.coverage', 'on') === '', 'E-17: a wrong value in another file does not refuse a good write', set('modules.coverage', 'on'));
  rmSync(localFile);

  // the list is whole
  const known = (k: string): boolean => [...SETTING_KINDS.keys()].some(x => k === x || k.startsWith(`${x}.`) || x.startsWith(`${k}.`));
  const defaults = [...flatten({ pr: PR_DEFAULTS, links: LINKS_DEFAULTS })];
  assert(defaults.every(([k]) => known(k)) && loadLines(defaults) === '', 'each built-in value is known and of its kind', loadLines(defaults));
  const src = new URL('../src', import.meta.url).pathname;
  const read = readdirSync(src, { recursive: true, encoding: 'utf-8' }).filter(f => f.endsWith('.ts')).flatMap(f => [...readFileSync(join(src, f), 'utf-8').matchAll(/get(?:Pr)?Setting\([^,()]+(?:\([^)]*\))?, '([^']+)'/g)].map(m => m[1]));
  assert(read.length > 30 && read.every(known), 'each key the source reads is in the list', read.filter(k => !known(k)).join(', '));

  console.error('\n📋 the commands in a fixture project (R-6, R-7, R-8, E-2, E-8, E-11, E-12, E-13)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-known-cmd-' });
  try {
    const file = join(g.kgDir, 'settings.json');
    const gUser = join(g.home, '.knowledge-graph', 'knowledge.json');
    const good = JSON.parse(readFileSync(file, 'utf-8'));
    const bad = { ...good, pr: { ...good.pr, remot: 'x' }, modules: { coverage: 'yes' } };
    const write = (o: unknown) => writeFileSync(file, JSON.stringify(o, null, 2));
    const session = async () => (await primeBlock(g.root, { userFile: gUser, env: {} })).lines;
    const run = (args: string[], cwd = g.root, env = g.env) => { const r = spawnSync(TSX, [CLI, ...args], { cwd, env, encoding: 'utf-8' }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
    const named = (t: string) => [t.split('F7 ').length - 1, t.split('F8 ').length - 1].join();
    write(good);
    const before = await session();
    const goodStatus = run(['change', 'status']).status;
    const goodLint = run(['change', 'lint']).status;
    const four = [['settings', 'show'], ['change', 'status'], ['change', 'setup', '--check'], ['doctor']];
    const statuses = () => four.map(args => run(args).status).join();
    const goodFour = statuses();
    write(bad);
    assert(before.length > 0 && JSON.stringify(await session()) === JSON.stringify(before), 'R-7: the session lines are the same with a mistake', before.join(' / '));
    const badFour = statuses();
    assert(/^\d+(,\d+){3}$/.test(goodFour) && badFour === goodFour, 'R-7: each of the four commands ends with the same exit code with a mistake', `${goodFour} / ${badFour}`);
    for (const args of [['settings', 'show'], ['change', 'status'], ['change', 'lint']]) {
      const r = run(args);
      assert(named(r.errOut) === '1,1' && named(r.out) === '0,0', `R-6: kg ${args.join(' ')} says each finding once, on the error output`, r.errOut || r.out);
    }
    assert(goodStatus !== null && goodLint !== null && run(['change', 'status']).status === goodStatus && run(['change', 'lint']).status === goodLint, 'E-2: change status and lint end as before');
    for (const args of [['doctor'], ['change', 'setup', '--check']]) {
      const r = run(args);
      assert(named(r.out) === '1,1', `R-6: kg ${args.join(' ')} lists each finding once, in its output`, r.out + r.errOut);
    }
    for (const [args, list] of [[['settings', 'show', '--json'], 'findings'], [['change', 'lint', '--json'], 'info']] as const) {
      const r = run([...args]);
      let found: unknown = null;
      try { found = JSON.parse(r.out)[list]; } catch { /* the check below fails and prints the output */ }
      assert(Array.isArray(found) && named(JSON.stringify(found)) === '1,1', `R-6: kg ${args.join(' ')} parses and holds them in ${list}`, r.out + r.errOut);
    }

    const gate = run(['change', 'gate', '--json']);
    let info: unknown = null;
    try { info = JSON.parse(gate.out).info; } catch { /* the check below fails and prints the output */ }
    assert(Array.isArray(info) && named(JSON.stringify(info)) === '1,1', 'R-6: kg change gate --json holds them in info', gate.out + gate.errOut);

    const bytes = () => readFileSync(file, 'utf-8');
    const held = bytes();
    for (const [key, value, rule] of [['pr.code_validator.requird', 'true', 'F7'], ['modules.impact', '"yes"', 'F8'], ['modules.import_graph', '{"pth":"x"}', 'F7']]) {
      const r = run(['settings', 'set', key, value, '--shared']);
      assert(r.status === 2 && (r.out + r.errOut).includes(`${rule} `) && bytes() === held, `R-8 / E-11: set ${key} ${value} exits 2 with ${rule} and writes nothing`, `status ${r.status}: ${r.out}${r.errOut}`);
    }
    const other = run(['settings', 'set', 'modules.impact', '"on"', '--shared']);
    const unset = run(['settings', 'unset', 'pr.remot', '--shared']);
    assert(other.status === 0 && unset.status === 0 && JSON.parse(bytes()).pr.remot === undefined, 'E-12: a mistake in the file stops neither another key nor its own unset', other.errOut + unset.errOut);

    write(bad);
    const wt = join(g.repo.tmp, 'wt');
    gitc(g.root, 'worktree', 'add', '-q', '-b', 'fix/wt', wt);
    const inWt = run(['settings', 'show'], wt);
    assert(inWt.errOut.includes(`F7 ${file}: pr.remot `) && inWt.errOut.includes(`F8 ${file}: modules.coverage `), 'E-13: in a linked worktree the line names the main folder\'s file in full', inWt.errOut);

    write({ ...good, pr: { ...good.pr, epic_reviewer: { ...good.pr.epic_reviewer, timeout_seconds: '1200' } } });
    const bin = join(g.repo.tmp, 'bin');
    writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${new URL('./fixtures/fake-runner.mjs', import.meta.url).pathname}" "$@"\n`);
    const answers = join(g.repo.tmp, 'answers.json');
    writeFileSync(answers, JSON.stringify([reviewAnswer()]));
    const review = run(['change', 'epic', 'review', g.beadRef], g.root, { ...g.env, PATH: `${bin}:${join(process.execPath, '..')}:/usr/bin:/bin`, FAKE_RUNNER_LOG: join(g.repo.tmp, 'fake.log'), FAKE_RUNNER_ANSWERS: answers });
    assert(review.status === 0 && review.errOut.includes('F8 '), 'E-8: with the time limit as the text "1200" the review runs to its end', `status ${review.status}: ${review.out}${review.errOut}`);
  } finally { g.cleanup(); }

  console.error('\n📋 the commit check decides the same with a mistake (R-7)');
  const c = await makeGoodPacketCopy({ prefix: 'kg-known-commit-' });
  try {
    // the record of the work skill: without it the flow is not required and the commit check does not run
    writeFileSync(join(c.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    mkdirSync(join(c.root, 'lib'), { recursive: true });
    writeFileSync(join(c.root, 'lib', 'new.dart'), 'void a() {}\n');
    gitc(c.root, 'add', 'lib/new.dart');
    const file = join(c.kgDir, 'settings.json');
    const good = JSON.parse(readFileSync(file, 'utf-8'));
    const bad = { ...good, pr: { ...good.pr, remot: 'x' }, modules: { coverage: 'yes' } };
    const decide = () => hookDecision({ command: 'git commit -m x', cwd: c.root, sessionId: '' }, { userFile: join(c.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const both = async () => {
      writeFileSync(file, JSON.stringify(good));
      const without = await decide();
      writeFileSync(file, JSON.stringify(bad));
      return [without, await decide()].map(r => JSON.stringify(r));
    };
    const [allowed, allowedBad] = await both();
    const output = join(c.dir, 'OUTPUT.md');
    writeFileSync(output, `${readFileSync(output, 'utf-8')}\nOne line the reviewer has not read.\n`);
    const [refused, refusedBad] = await both();
    // the refusal of the same staged file shows that the check runs and reads this packet; a commit it lets pass says nothing
    assert(JSON.parse(refused).code === 2 && JSON.parse(refused).lines.length > 0, 'R-7: the commit check refuses the commit once the reviewed text changed', refused);
    assert(refusedBad === refused, 'R-7: a refused commit gets the same code and lines with a mistake', `${refused} / ${refusedBad}`);
    assert(allowed === JSON.stringify({ code: 0, lines: [] }) && allowedBad === allowed, 'R-7: a commit that passes gets the same code and lines with a mistake', `${allowed} / ${allowedBad}`);
  } finally { c.cleanup(); }

  console.error('\n📋 dates and old names (R-2)');
  writeFileSync(userFile, '{}');
  for (const d of ['2026-13-45', '2026-02-30', '2026-00-10']) assert(lines({ links: { refs_only_since: d } }).join().includes(`links.refs_only_since must be a date like "2026-12-10", not "${d}"`), `R-2: ${d} is no date`, lines({ links: { refs_only_since: d } }).join());
  assert(lines({ links: { refs_only_since: '2028-02-29' } }).length === 0, 'R-2: a leap day is a date');
  assert(lines({ pr: { runners: { claude: { model: 5 } } } }).every(l => l.startsWith('F5 ')), 'E-6: an old name below pr.runners is not judged', lines({ pr: { runners: { claude: { model: 5 } } } }).join(' / '));

  console.error('\n📋 no line shows a secret (R-5, E-19)');
  // each way a secret reaches a line: a value in place of a main group, a value of a setting, a name as a group or as a setting
  for (const [o, want, secret] of [
    [{ pr: 'ghp_abcdefghijklmnop' }, 'pr must be a group of settings, not <hidden>', 'ghp_abc'],
    [{ links: 'sk-live-123' }, 'links must be a group of settings, not <hidden>', 'sk-live'],
    [{ pr: { 'sk-live-1234': 1 } }, 'pr.<hidden> is not a setting this kg knows', 'sk-live'],
    [{ pr: { gate: { 'glpat-abc': 1 } } }, 'pr.gate.<hidden> is not a setting this kg knows', 'glpat-'],
    [{ 'sk-live-1234': {} }, '<hidden> is not a group of settings', 'sk-live'],
    [{ token: 'x' }, '<hidden> is not a group of settings', '"token"'],
  ] as Array<[unknown, string, string]>) {
    for (const [from, more] of [['the shared file', {}], ['KG_SETTINGS', { env: { KG_SETTINGS: JSON.stringify(o) } }]] as const) {
      const found = load(from === 'KG_SETTINGS' ? {} : o, more).findings;
      const text = JSON.stringify(found);
      assert(found.some(f => f.message.includes(want)) && !text.includes(secret), `E-19: ${want} (${from}), no line and no field holds the secret`, text);
    }
  }

  console.error('\n📋 set looks above the written key for F8 too (R-8, E-20)');
  for (const [held, key] of [
    [{ pr: { remote: { x: 1 } } }, 'pr.remote.y'],
    [{ pr: { hosts: { github: { a: 1 } } } }, 'pr.hosts.github.b'],
    [{ modules: { pre_edit: { x: 1 } } }, 'modules.pre_edit.y'],
    [{ pr: { 'sk-live-1234': 1 } }, 'pr.sk-live-1234'],
  ] as Array<[unknown, string]>) {
    writeFileSync(shared, JSON.stringify(held));
    const was = readFileSync(shared, 'utf-8');
    const said = set(key, 2);
    assert(/^F[78] /.test(said) && !said.includes('sk-live') && readFileSync(shared, 'utf-8') === was, `E-20: set ${key.replace(/sk-.*/, '<secret>')} is refused and writes nothing`, said);
  }

  console.error('\n📋 names with dots, two secret names, a value above the key, __proto__ (E-21 to E-24)');
  {
    const dotted = load({ pr: { 'glpat-abc.01.TAIL9': 1 }, 'eyJabc.eyJdef.TAILSIG': {} });
    const text = JSON.stringify(dotted.findings);
    assert(dotted.findings.some(f => f.message.includes('pr.<hidden> is not a setting')) && dotted.findings.some(f => f.key === '<hidden>') && !text.includes('TAIL'), 'E-21: a name with dots is one <hidden>, in the line and in the key', text);
    const two = load({ pr: { my_token: 'a', 'sk-x': 1 } }).findings;
    assert(two.some(f => f.rule === 'F3' && f.key === 'pr.my_token') && two.some(f => f.rule === 'F7' && f.message.includes('pr.<hidden> is not')), 'E-23: F3 for one secret name keeps the F7 of the other', JSON.stringify(two));
    assert(set('pr.sk-x', 2).startsWith('F7 '), 'E-23: set of the secret name is refused', set('pr.sk-x', 2));
    writeFileSync(shared, JSON.stringify({ pr: { 'sk-a': 1 } }));
    const added = readFileSync(shared, 'utf-8');
    assert(set('pr.gate', { 'sk-b': 1 }).startsWith('F7 ') && readFileSync(shared, 'utf-8') === added, 'R-8: a second secret name a write adds is a new finding', set('pr.gate', { 'sk-b': 1 }));
    for (const [held, key, value, want] of [
      [{ pr: 'ghp_TAILabcdef' }, 'pr.remote', 'origin', `F8 ${F}: pr must be a group of settings, not <hidden>`],
      [{ pr: { remote: 5 } }, 'pr.remote.y', 2, `F8 ${F}: pr.remote must be a text that is not empty, not 5`],
      [{ pr: { remote: 'origin' } }, 'pr.remote.y', 2, 'pr.remote is not a group'],
      // F3 refuses a secret under pr.note, so that key has no F7 line to give
      [{ pr: { note: 'ghp_TAILabcdef' } }, 'pr.note.y', 2, 'pr.note is not a group'],
      [{ pr: { note: 'x' } }, 'pr.note.y', 2, `F7 ${F}: pr.note is not a setting this kg knows`],
      [{ pr: { 'sk-TAIL': 'x' } }, 'pr.sk-TAIL.y', 2, `F7 ${F}: pr.<hidden> is not a setting this kg knows`],
    ] as Array<[unknown, string, unknown, string]>) {
      writeFileSync(shared, JSON.stringify(held));
      const was = readFileSync(shared, 'utf-8');
      const said = set(key, value);
      assert(said.includes(want) && !said.includes('TAIL') && readFileSync(shared, 'utf-8') === was, `E-22: set ${key.replace(/sk-TAIL/, '<secret>')}: ${want.replace(/^F\d [^:]*: /, '')}`, said);
    }
    rmSync(shared);
    const proto = set('pr.__proto__.x', 2);
    assert(proto.startsWith(`F7 ${F}: pr.__proto__ is not a setting this kg knows`) && !existsSync(shared) && ({} as Record<string, unknown>).x === undefined, 'E-24: set pr.__proto__.x is refused and writes no file', proto);
    assert(set('pr.constructor.x', 2).startsWith(`F7 ${F}: pr.constructor is not`) && !existsSync(shared), 'R-8: a name the object holds by itself is judged like any other', set('pr.constructor.x', 2));
  }
  console.error('\n📋 one test of what is shown, and a key judged by its full name (E-25, E-26)');
  {
    writeFileSync(userFile, '{}');
    for (const [o, want] of [
      [{ 'password.hunter2': 1 }, `F7 ${F}: <hidden> is not a group of settings`],
      [{ pr: { 'password.hunter2': {} } }, `F7 ${F}: pr.<hidden> is not a setting this kg knows`],
    ] as Array<[unknown, string]>) {
      const found = load(o).findings;
      assert(found.some(f => f.message.startsWith(want)) && !JSON.stringify(found).includes('hunter2'), `E-25: ${want.replace(/^F7 [^:]*: /, '')}, no line and no key holds the rest`, JSON.stringify(found));
    }
    rmSync(shared, { force: true });
    const unset = (key: string): string => { try { unsetSetting({ projectRoot: join(tmp, 'p'), userFile, env: {}, layer: 'shared', key }); return ''; } catch (e) { return (e as Error).message; } };
    const behind = set('pr.sk-live-1234.__proto__', 2);
    assert(behind.startsWith(`F7 ${F}: pr.<hidden> is not a setting this kg knows`) && !behind.includes('sk-live') && !existsSync(shared), 'E-25: set shows nothing behind a hidden name', behind);
    for (const [verb, said] of [['set', set('sk-live-1234.x', 1)], ['unset', unset('sk-live-1234.x')]]) {
      assert(said.startsWith('<hidden> is not a setting') && !said.includes('sk-live'), `E-25: ${verb} of a key outside the four groups shows no secret`, said);
    }
    let inTree = '';
    try { setSetting({ projectRoot: join(tmp, 'p'), fullPaths: true, userFile, env: {}, layer: 'user', key: 'pr.__proto__.x' }, 2); } catch (e) { inTree = (e as Error).message; }
    assert(inTree.startsWith('F7 ~/.knowledge-graph/knowledge.json: pr.__proto__ '), 'R-8: the __proto__ line names the user file as the other F lines do, in a linked worktree too', inTree);

    writeFileSync(userFile, JSON.stringify({ agents: { 'launchers.codex': ['x'] } }));
    const below = lines({ pr: { 'runners.own.x': 1, 'hotfix.y': 1 } }).filter(l => /^F[78] /.test(l));
    assert(below.length === 0, 'E-26: a dotted name below a group that is not looked into or a retired entry gives nothing', below.join(' / '));
    writeFileSync(userFile, '{}');
    assert(lines({ pr: { 'runners.claude.model': 5 } }).every(l => l.startsWith('F5 ')), 'E-6: a dotted old name below pr.runners is not judged', lines({ pr: { 'runners.claude.model': 5 } }).join(' / '));
    for (const o of [{ pr: { 'remote.x': 1 } }, { pr: { 'gate.requird': 1 } }]) assert(lines(o).length === 1 && lines(o)[0].startsWith(`F7 ${F}: `), `E-26: ${JSON.stringify(o)} is F7`, lines(o).join(' / '));
  }
  console.error('\n📋 set refuses a finding that stands at, below or above the written key (R-8, E-28, E-29)');
  writeFileSync(userFile, '{}');
  for (const [held, key, value, want] of [
    [{ pr: { api_token: 'a' } }, 'pr.api_token', 'b', 'F3'],
    [{ modules: { coverage: 'sk-a' } }, 'modules.coverage', 'sk-b', 'F3'],
    [{ pr: { hosts: { github: ['sk-a'] } } }, 'pr.hosts.github', ['sk-b'], 'F3'],
    [{ pr: { code_validator: {}, 'code_validator.timeout_seconds': 'ten' } }, 'pr.code_validator.timeout_seconds', 900, 'F8'],
    // below the written key (a name with a dot in it), and above it (the file's per-machine table)
    [{ pr: { 'code_validator.timeout_seconds': 'ten' } }, 'pr.code_validator', { model: 'opus' }, 'F8'],
    [{ agents: { launchers: { a: ['x'] } } }, 'agents.launchers.b', ['y'], 'F1'],
  ] as Array<[unknown, string, unknown, string]>) {
    writeFileSync(shared, JSON.stringify(held));
    const was = readFileSync(shared, 'utf-8');
    const said = set(key, value);
    assert(said.startsWith(`${want} ${F}: `) && readFileSync(shared, 'utf-8') === was, `${want === 'F3' ? 'E-28' : want === 'F8' ? 'E-29' : 'R-8'}: set ${key} is refused with ${want} and writes nothing`, said || 'written');
    writeFileSync(shared, was);
    const other = set('pr.remote', 'origin');
    assert(other === '', `R-8: the ${want} at ${key} does not refuse the write of pr.remote`, other);
  }
  writeFileSync(shared, JSON.stringify({ pr: { hosts: { github: ['sk-a'] } } }));
  const repaired = set('pr.hosts.github', ['github.com']);
  assert(repaired === '', 'R-8: a write that takes the finding away is accepted', repaired);
  rmSync(shared);

  {
    const h = await makeGoodPacketCopy({ prefix: 'kg-known-dots-' });
    try {
      const file = join(h.kgDir, 'settings.json');
      const good = JSON.parse(readFileSync(file, 'utf-8'));
      const commands = [['settings', 'show', '--json'], ['settings', 'show'], ['change', 'status'], ['change', 'setup', '--check'], ['doctor']];
      const run = (args: string[]) => spawnSync(TSX, [CLI, ...args], { cwd: h.root, env: h.env, encoding: 'utf-8' });
      // a main group of that name is in no list of settings: no command shows any part of it
      writeFileSync(file, JSON.stringify({ ...good, 'eyJabc.eyJdef.TAILSIG': {} }, null, 2));
      for (const args of commands) {
        const r = run(args);
        assert(`${r.stdout}${r.stderr}`.includes('<hidden>') && !`${r.stdout}${r.stderr}`.includes('TAIL'), `E-21: kg ${args.join(' ')} shows no part of a main group's name`, r.stdout + r.stderr);
      }
      // a name below a main group is listed by the rows of `settings show` and `doctor`, as before; the findings must not hold it
      writeFileSync(file, JSON.stringify({ ...good, pr: { ...good.pr, 'glpat-abc.01.TAIL9': 1 } }, null, 2));
      for (const args of commands) {
        const r = run(args);
        const all = `${r.stdout}${r.stderr}`;
        const said = args.includes('--json') ? JSON.stringify(JSON.parse(r.stdout).findings) : all.split('\n').filter(l => l.includes('F7 ')).join('\n');
        assert(said.includes('pr.<hidden> is not') && !said.includes('TAIL'), `E-21: the finding of kg ${args.join(' ')} shows no part of the name`, all);
      }
    } finally { h.cleanup(); }
  }

  console.error('\n📋 each finding once, whatever ends the command (R-6, E-18)');
  const h = await makeGoodPacketCopy({ prefix: 'kg-known-once-' });
  try {
    const file = join(h.kgDir, 'settings.json');
    const good = JSON.parse(readFileSync(file, 'utf-8'));
    const bad = { ...good, pr: { ...good.pr, remot: 'x' }, modules: { coverage: 'yes' } };
    const write = (o: unknown) => writeFileSync(file, JSON.stringify(o, null, 2));
    const bin = join(h.repo.tmp, 'bin');
    writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${new URL('./fixtures/fake-runner.mjs', import.meta.url).pathname}" "$@"\n`);
    const answers = join(h.repo.tmp, 'answers.json');
    writeFileSync(answers, JSON.stringify([reviewAnswer()]));
    const env = { ...h.env, PATH: `${bin}:${join(process.execPath, '..')}:/usr/bin:/bin`, FAKE_RUNNER_LOG: join(h.repo.tmp, 'fake.log'), FAKE_RUNNER_ANSWERS: answers };
    const once = (args: string[], name: string, want = '1,1') => {
      const r = spawnSync(TSX, [CLI, 'change', ...args], { cwd: h.root, env, encoding: 'utf-8' });
      const all = `${r.stdout}${r.stderr}`;
      assert([all.split('F7 ').length - 1, all.split('F8 ').length - 1].join() === want, `E-18: ${name}: kg change ${args.join(' ')} prints each line once`, `status ${r.status}: ${all}`);
    };
    write(bad);
    once(['export', '--draft'], 'with a packet');
    once(['modules', '--diff', '--write'], 'with a packet');
    once(['tick', 'T-9.9'], 'with a packet');
    once(['output', 'review'], 'with a packet');

    mkdirSync(join(h.kgDir, 'pr-templates'), { recursive: true });
    writeFileSync(join(h.kgDir, 'pr-templates', 'set.json'), '{');
    assert(spawnSync(TSX, [CLI, 'change', 'lint'], { cwd: h.root, env, encoding: 'utf-8' }).status === 4, 'E-18: an uncommitted template folder is not usable');
    for (const args of [['lint'], ['gate'], ['tick', 'T-9.9'], ['status']]) once(args, 'a template set that is not usable');
    rmSync(join(h.kgDir, 'pr-templates'), { recursive: true, force: true });

    gitc(h.root, 'checkout', '-q', '-b', 'fix/no-packet');
    for (const args of [['status'], ['lint'], ['gate'], ['tick', 'T-9.9'], ['export', '--draft'], ['modules', '--diff', '--write']]) once(args, 'a branch without a packet');
    write({ ...good, pr: 'x', modules: { coverage: 'yes' }, extra: 1 });
    for (const args of [['status'], ['lint'], ['gate'], ['tick', 'T-9.9']]) once(args, 'a pr that is a text', '1,2');
  } finally { h.cleanup(); }

  console.error('\n📋 the docs (R-12)');
  const doc = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf-8');
  const row = (p: string, start: string): string => doc(p).split('\n').find(l => l.startsWith(start)) ?? '';
  for (const cmd of ['doctor', 'settings show', 'settings set']) assert(hasRule(row('docs/cli.md', `| \`${cmd}`), 'F7') && hasRule(row('docs/cli.md', `| \`${cmd}`), 'F8'), `docs/cli.md: the row ${cmd} names F7 and F8`);
  const flow = doc('.claude/rules/pr-flow.md');
  assert(hasRule(flow, 'F7') && hasRule(flow, 'F8') && flow.includes('writeFindings') && !flow.includes('fatalFindings'), 'pr-flow.md: F7, F8 and the new name');
  for (const [p, names] of [['docs/key-files.md', ['src/pr/known-settings.ts', 'settings-known-test.ts', 'settings-effect-test.ts']], ['docs/testing.md', ['settings-known-test.ts', 'settings-effect-test.ts']], ['docs/architect/M10-pr-packet/module.yaml', ['src/pr/known-settings.ts']]] as const) {
    assert(names.every(n => doc(p).includes(n)), `${p} names ${names.join(', ')}`);
  }
  assert(JSON.parse(doc('.knowledge-graph/settings.json')).pr.handover === undefined, 'this repository\'s settings file holds no pr.handover');
} finally { rmSync(tmp, { recursive: true, force: true }); }
function loadLines(_: unknown): string { return lines({ pr: PR_DEFAULTS, links: LINKS_DEFAULTS }).join(' / '); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
