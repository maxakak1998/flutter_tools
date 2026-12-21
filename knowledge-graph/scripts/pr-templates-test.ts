#!/usr/bin/env npx tsx
/** Templates (spec 6.1-6.7, tests 14.2). Temp copies of the shipped set and scratch repos only. */
import { spawnSync } from 'child_process';
import { existsSync, readdirSync } from 'fs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, cpSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { makeRepo, gitc, commitAll } from './fixtures/pr-git.js';
import { fullTemplateCheck, shortCheckProblems } from '../src/pr/lint.js';
import {
  shippedTemplatesDir, loadTemplateSet, activeTemplateSet, rolesHash, effectiveModes, ignoredModesInfo, checkTemplateSet, formatProblem,
  type TemplateSet,
} from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-templates-')));
let n = 0;
/** A temp copy of the shipped set, changed by `edit(dir)`. */
function copy(edit: (dir: string) => void = () => {}): string {
  const dir = join(tmp, `set${n++}`);
  cpSync(shippedTemplatesDir(), dir, { recursive: true });
  edit(dir);
  return dir;
}
const rd = (dir: string, f: string) => readFileSync(join(dir, f), 'utf-8');
const wr = (dir: string, f: string, s: string) => writeFileSync(join(dir, f), s);
const json = (dir: string, f: string) => JSON.parse(rd(dir, f));
const wjson = (dir: string, f: string, v: unknown) => wr(dir, f, JSON.stringify(v, null, 2));
/** The rule ids a set produces (load + check). */
function rules(dir: string): string[] {
  const loaded = loadTemplateSet(dir, 'project');
  const probs = [...loaded.problems];
  if (loaded.set) probs.push(...checkTemplateSet(loaded.set, effectiveModes(loaded.set, undefined)).problems);
  return [...new Set(probs.map(p => p.rule))].sort();
}

try {
  // --- B3: loading, T1, roles hash, effective modes
  const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped');
  assert(shipped.problems.length === 0 && shipped.set !== null, 'the shipped set loads with no T1 problem', shipped.problems.map(formatProblem).join('; '));
  const set = shipped.set as TemplateSet;
  assert(set.set.name === 'company-2026-12' && set.set.files.join() === 'EPIC,OUTPUT,TODO,EVIDENCE', 'set.json read');
  assert(Object.keys(set.roles).sort().join() === 'ACCOUNT,EPIC,EVIDENCE,OUTPUT,PR_BODY,REVIEW_PROMPT,TODO,VALIDATION_PROMPT', 'roles of every file, step prompt, the body file and the account file');
  // EV-1: the shipped set v3 declares and loads the account file; a set without the key loads and checks as before (E-1)
  assert(set.set.version === 5 && set.set.account === 'ACCOUNT' && !set.set.files.includes('ACCOUNT'), 'v5: set.json declares the account file, which is not a packet slot');
  assert((set.roles.ACCOUNT.sections ?? []).map(x => x.key ?? x.role).join() === 'summary,what_was_built,user_changes,choices,checks_reviews,tests,risks,pending' && set.roles.ACCOUNT.sections?.filter(x => x.required).length === 7 && set.roles.ACCOUNT.sections?.find(x => x.role === 'risks')?.required === false && set.roles.ACCOUNT.sections?.[6].none_text === 'None.' && set.roles.ACCOUNT.sections?.[7].none_text === 'None.', 'the account roles declare seven required sections and the optional risks section (before Pending), each with its none-text');
  assert((set.texts.ACCOUNT.match(/<[^<>\n]+>/g) ?? []).length === 8 && set.texts.ACCOUNT.startsWith('# Account: {name}\n'), 'the account text holds the title line and one placeholder per section');
  assert(rolesHash(set, set.set.files) === rolesHash({ ...set, set: { ...set.set, account: undefined } }, set.set.files), 'the account file is outside the roles hash');
  const noAcc = copy(d => { const sj = json(d, 'set.json'); delete sj.account; wjson(d, 'set.json', sj); unlinkSync(join(d, 'ACCOUNT.md')); unlinkSync(join(d, 'ACCOUNT.roles.json')); });
  const noAccLoaded = loadTemplateSet(noAcc, 'project');
  assert(noAccLoaded.set !== null && noAccLoaded.set.texts.ACCOUNT === undefined && rules(noAcc).length === 0, 'E-1: a set without the account key loads and passes the checks');
  assert(set.texts.EPIC.startsWith('EPIC: Bulk Invoice Export'), 'template texts read');

  const full = rolesHash(set, ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE']);
  assert(/^sha256:[0-9a-f]{64}$/.test(full), 'roles hash format');
  const renamed = loadTemplateSet(copy(d => { const r = json(d, 'EPIC.roles.json'); r.sections[6].heading = '# Non-goals'; wjson(d, 'EPIC.roles.json', r); }), 'project').set as TemplateSet;
  assert(rolesHash(renamed, ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE']) !== full, 'renaming an Epic heading changes the full-mode roles hash');
  const reworded = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('independent', 'careful'))), 'project').set as TemplateSet;
  assert(rolesHash(reworded, set.set.files) === rolesHash(set, set.set.files), 'rewording a template text leaves the roles hash alone');

  assert(Object.keys(effectiveModes(set, undefined)).join() === 'full' && effectiveModes(set, undefined).full.join() === set.set.files.join(), 'effective modes: full, every file of the set');
  const extra = { full: ['EPIC', 'EVIDENCE'], hotfix: ['TODO', 'EVIDENCE'] };
  assert(Object.keys(effectiveModes(set, extra)).join() === 'full' && effectiveModes(set, extra).full.join() === set.set.files.join(), 'a pr.gate.modes setting never changes the modes [M1]');
  const ign = ignoredModesInfo(set, extra);
  assert(ign.length === 2 && ign.includes('info: pr.gate.modes hotfix ignored: every packet needs every file (decision 311b346c)') && ign.some(l => l.includes('pr.gate.modes full ignored')), 'ignored modes: one info line each', ign.join('; '));
  assert(ignoredModesInfo(set, undefined).length === 0, 'the shipped set.json: no ignored mode');

  assert(rules(copy(d => unlinkSync(join(d, 'OUTPUT.roles.json')))).join() === 'T1', 'T1: a missing roles file');
  assert(rules(copy(d => wr(d, 'NOTES.md', 'x'))).join() === 'T1', 'T1: a file that is not part of the set');
  assert(rules(copy(d => wr(d, 'set.json', '{ nope'))).join() === 'T1', 'T1: set.json does not parse');

  // --- B4: T2-T5, T8; one broken copy per rule makes exactly that rule fire
  assert(rules(shippedTemplatesDir()).length === 0, 'the shipped set passes T1-T5 and T8', rules(shippedTemplatesDir()).join());
  const broken: Array<[string, (d: string) => void]> = [
    ['T2', d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope\n', ''))],
    ['T2', d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Goal\n', '').replace('# Users\n', '# Users\n# Goal\n'))],
    ['T2', d => wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace('| Requirement | Evidence | Status |', '| Requirement | Proof | Status |'))],
    ['T2', d => wr(d, 'TODO.md', rd(d, 'TODO.md').replace(/^Goal: .*\n/m, ''))],
    ['T2', d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('### Missing Evidence\n', ''))],
    ['T3', d => { const r = json(d, 'EPIC.roles.json'); r.sections[0].role = 'sectoin'; wjson(d, 'EPIC.roles.json', r); }],
    ['T3', d => { const r = json(d, 'EVIDENCE.roles.json'); r.sections[1].table.columns[2].role = 'statuss'; wjson(d, 'EVIDENCE.roles.json', r); }],
    ['T4', d => { const r = json(d, 'TODO.roles.json'); r.sections[0].parts[1].list.serves.push('hazards'); wjson(d, 'TODO.roles.json', r); }],
    ['T4', d => { const r = json(d, 'OUTPUT.roles.json'); r.sections[3].list.id_prefix = 'R'; wjson(d, 'OUTPUT.roles.json', r); }],
    ['T5', d => { const r = json(d, 'EVIDENCE.roles.json'); delete r.sections[1].table.status_words.not_proven; wjson(d, 'EVIDENCE.roles.json', r); }],
    ['T5', d => { const r = json(d, 'VALIDATION_PROMPT.roles.json'); r.output.verdict.words.fail = 'PASS'; wjson(d, 'VALIDATION_PROMPT.roles.json', r); }],
  ];
  for (const [rule, edit] of broken) {
    const got = rules(copy(edit));
    assert(got.join() === rule, `${rule} fires alone for its broken copy`, got.join());
  }
  // [M1] an extra mode in set.json is an info line, never a template problem (a K1 failure would switch the gate off)
  const hot = loadTemplateSet(copy(d => { const s = json(d, 'set.json'); s.modes.hotfix = ['TODO']; wjson(d, 'set.json', s); }), 'project').set as TemplateSet;
  assert(checkTemplateSet(hot, effectiveModes(hot, undefined)).problems.length === 0, 'set.json with a hotfix mode: no template problem');
  assert(ignoredModesInfo(hot, undefined).join() === 'info: pr.gate.modes hotfix ignored: every packet needs every file (decision 311b346c)', 'set.json with a hotfix mode: the info line');
  const nomodes = loadTemplateSet(copy(d => { const s = json(d, 'set.json'); delete s.modes; wjson(d, 'set.json', s); }), 'project');
  assert(nomodes.set !== null && nomodes.problems.length === 0 && ignoredModesInfo(nomodes.set, undefined).length === 0, 'set.json without modes: loads, no T1, no info');
  const t8 = checkTemplateSet(set, { full: ['EPIC', 'OUTPUT'] }).problems;
  assert(t8.some(p => p.rule === 'T8' && p.reason.includes('"full"')), 'T8 still checks the full mode', t8.map(formatProblem).join('; '));
  const msg = checkTemplateSet(loadTemplateSet(copy(d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope\n', ''))), 'project').set as TemplateSet, effectiveModes(set, undefined)).problems[0];
  assert(formatProblem(msg) === 'T2 EPIC.md: heading "# Out of scope" is declared but not in the text', 'T2 message as spec 6.6', formatProblem(msg));

  // --- C6: T6 and skipped-rule info lines
  const fullRules = (dir: string) => {
    const l = loadTemplateSet(dir, 'project');
    return l.set ? [...new Set(fullTemplateCheck(l.set, effectiveModes(l.set, undefined)).problems.map(p => p.rule))].sort().join() : 'T1';
  };
  assert(fullRules(shippedTemplatesDir()) === '', 'the shipped set passes T6');
  const t6 = fullRules(copy(d => wr(d, 'TODO.md', rd(d, 'TODO.md').replace('- [ ] [T-1.1] ', '- [ ] '))));
  assert(t6 === 'T6', 'T6: an example item without an id', t6);
  const t6b = fullRules(copy(d => wr(d, 'OUTPUT.md', rd(d, 'OUTPUT.md').replace('(AC-2, BR-2)', '(AC-2, BR-9)'))));
  assert(t6b === 'T6', 'T6: an example reference to a missing item', t6b);
  for (const [rule, ed] of broken) assert(fullRules(copy(ed)) === rule, `${rule} broken copy: T6 stays silent`);

  // --- U4b: the short pre-filled texts (short_dir) and T10
  const shortSet = loadTemplateSet(shippedTemplatesDir(), 'shipped').set;
  assert(!!shortSet?.shortTexts && Object.keys(shortSet.shortTexts).sort().join() === 'EPIC,EVIDENCE,OUTPUT,TODO', 'the loader reads one short text per file of the set');
  assert(loadTemplateSet(copy(d => { const s = json(d, 'set.json'); delete s.short_dir; wjson(d, 'set.json', s); rmSync(join(d, 'short'), { recursive: true }); }), 'project').set?.shortTexts === undefined, 'no short_dir: no short texts, set still loads');
  // a broken short folder never nulls the set (that would be a K1 and switch the gate off): the short texts are dropped, the problem is kept
  const shortProbs = (dir: string) => { const s = loadTemplateSet(dir, 'project').set as TemplateSet | null; return s ? { set: s, probs: shortCheckProblems(s), full: fullRules(dir) } : null; };
  const noShortFile = shortProbs(copy(d => unlinkSync(join(d, 'short', 'TODO.md'))));
  assert(!!noShortFile && !noShortFile.set.shortTexts && noShortFile.full === '' && noShortFile.probs.some(p => p.rule === 'T1' && p.reason === 'short/TODO.md is missing'), 'a missing short text: set loads, shortTexts dropped, T1 kept for templates check', JSON.stringify(noShortFile?.probs));
  const noShortDir = shortProbs(copy(d => rmSync(join(d, 'short'), { recursive: true })));
  assert(!!noShortDir && !noShortDir.set.shortTexts && noShortDir.full === '' && noShortDir.probs.some(p => p.rule === 'T1' && p.reason.includes('short_dir')), 'short_dir names no folder: same', JSON.stringify(noShortDir?.probs));
  for (const bad of ['..', 'a/b', '.']) {
    const e = shortProbs(copy(d => { const s = json(d, 'set.json'); s.short_dir = bad; wjson(d, 'set.json', s); }));
    assert(!!e && !e.set.shortTexts && e.probs.some(p => p.rule === 'T1'), `short_dir ${JSON.stringify(bad)} is refused`);
  }
  const t10 = shortProbs(copy(d => wr(d, 'short/TODO.md', rd(d, 'short/TODO.md').replace('- [ ] [T-1.1] ', '- [ ] '))));
  assert(!!t10 && t10.full === '' && t10.probs.length > 0 && t10.probs.every(p => p.rule === 'T10'), 'T10: a short text with an item without an id (templates check only, the gate stays on)', JSON.stringify(t10?.probs));
  const t10b = shortProbs(copy(d => wr(d, 'short/OUTPUT.md', rd(d, 'short/OUTPUT.md').replace('(AC-1, BR-1)', '(AC-9)'))));
  assert(!!t10b && t10b.probs.some(p => p.rule === 'T10'), 'T10: a short text with a reference to a missing item');
  const t10c = shortProbs(copy(d => wr(d, 'short/EPIC.md', rd(d, 'short/EPIC.md').replace('# Goal\n', ''))));
  assert(!!t10c && t10c.probs.some(p => p.rule === 'T10'), 'T10: a short text that misses a declared heading');
  assert(shortProbs(shippedTemplatesDir())?.probs.length === 0, 'the shipped short texts pass T10');
  const info = fullTemplateCheck(set, effectiveModes(set, undefined)).info;
  assert(info.length === 0, 'the full mode skips no rule', info.join('; '));

  // --- K1 lookup (spec 6.1)
  const r = makeRepo('kg-pr-k1-');
  try {
    const a1 = activeTemplateSet(r.root, undefined);
    assert(a1.source === 'shipped' && a1.set !== null && a1.k1.length === 0, 'no project folder: the shipped set');
    const proj = join(r.root, '.knowledge-graph', 'pr-templates');
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    cpSync(shippedTemplatesDir(), proj, { recursive: true });
    const a2 = activeTemplateSet(r.root, undefined);
    assert(a2.set === null && a2.k1.some(l => l.startsWith('K1 template: .knowledge-graph/pr-templates/') && l.includes('is not committed')), 'untracked project folder: K1 naming the folder, no fallback to the shipped set', a2.k1.join('; '));
    commitAll(r.root, 'templates');
    const a3 = activeTemplateSet(r.root, undefined);
    assert(a3.source === 'project' && a3.set !== null && a3.k1.length === 0, 'committed project folder: it is the set');
    writeFileSync(join(proj, 'EPIC.md'), `${readFileSync(join(proj, 'EPIC.md'), 'utf-8')}\nextra\n`);
    const a4 = activeTemplateSet(r.root, undefined);
    assert(a4.set === null && a4.k1.some(l => l === 'K1 template: .knowledge-graph/pr-templates/EPIC.md has uncommitted edits | fix: commit or revert the template edit'), 'an uncommitted edit: K1 with the spec 6.1 line', a4.k1.join('; '));
    gitc(r.root, 'checkout', '--', '.');
    // the committed check covers the short folder too (U4b)
    writeFileSync(join(proj, 'short', 'TODO.md'), `${readFileSync(join(proj, 'short', 'TODO.md'), 'utf-8')}\nextra\n`);
    const a5 = activeTemplateSet(r.root, undefined);
    assert(a5.set === null && a5.k1.some(l => l.startsWith('K1 template: .knowledge-graph/pr-templates/short/TODO.md has uncommitted edits')), 'an uncommitted edit in short/: K1 naming the file', a5.k1.join('; '));
    gitc(r.root, 'checkout', '--', '.');
    writeFileSync(join(proj, 'short', 'NEW.md'), 'x\n');
    const a6 = activeTemplateSet(r.root, undefined);
    assert(a6.set === null && a6.k1.some(l => l.includes('short/NEW.md is not committed')), 'an untracked file in short/: K1', a6.k1.join('; '));
    rmSync(join(proj, 'short', 'NEW.md'));
    // a broken short text never reaches K1: the set stays usable and one info line says why
    unlinkSync(join(proj, 'short', 'OUTPUT.md'));
    commitAll(r.root, 'break short');
    const a7 = activeTemplateSet(r.root, undefined, fullTemplateCheck);
    assert(a7.set !== null && a7.k1.length === 0 && a7.info.some(l => l.startsWith('info: short texts ignored: T1 set.json: short/OUTPUT.md is missing')), 'a broken short text: set usable, an info line', a7.k1.join('; ') + a7.info.join('; '));
  } finally { r.cleanup(); }

  // T7 (spec 6.6; sub-project 4): every {{slot}} of a step prompt is declared, and every declared slot occurs
  assert(!rules(copy()).includes('T7'), 'T7: the shipped prompt passes');
  const t7a = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace(' at repos {{repo}}', ''))), 'project').set as TemplateSet;
  const pa = checkTemplateSet(t7a, t7a.set.modes).problems.filter(p => p.rule === 'T7');
  assert(pa.length === 1 && formatProblem(pa[0]) === 'T7 VALIDATION_PROMPT.md: slot {{repo}} is declared but absent', 'T7: a declared slot missing from the text', pa.map(formatProblem).join('; '));
  const t7b = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', `${rd(d, 'VALIDATION_PROMPT.md')}Ticket: {{ticket}}\n`)), 'project').set as TemplateSet;
  assert(checkTemplateSet(t7b, t7b.set.modes).problems.some(p => p.rule === 'T7' && p.reason === 'slot {{ticket}} is used but not declared'), 'T7: an undeclared slot in the text');
  const t7c = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', `${rd(d, 'VALIDATION_PROMPT.md')}Repo again: {{ repo }}\n`)), 'project').set as TemplateSet;
  assert(checkTemplateSet(t7c, t7c.set.modes).problems.some(p => p.rule === 'T7' && p.reason === 'slot {{ repo }} is used but not declared'), 'T7: a {{ spaced }} token is seen too');
  const t7d = loadTemplateSet(copy(d => {
    wr(d, 'VALIDATION_PROMPT.md', `${rd(d, 'VALIDATION_PROMPT.md')}Ticket: {{ticket}}\n`);
    wr(d, 'VALIDATION_PROMPT.roles.json', rd(d, 'VALIDATION_PROMPT.roles.json').replace('"repo": "{{repo}}"', '"repo": "{{repo}}", "ticket": "{{ticket}}"'));
  }), 'project').set as TemplateSet;
  assert(checkTemplateSet(t7d, t7d.set.modes).problems.some(p => p.rule === 'T7' && p.reason === 'slot {{ticket}} is declared but the validator never fills it'), 'T7: a declared slot the prompt builder does not fill');

  // U6b: the evidence-files section and the PR/MR body file
  const shipped6b = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  assert(shipped6b.set.pr_body === 'PR_BODY' && shipped6b.roles.PR_BODY?.embeds !== undefined && !shipped6b.set.files.includes('PR_BODY'), 'U6b: set.json names the body file, which is not a packet slot');
  assert((shipped6b.roles.EVIDENCE.sections ?? []).some(s => s.role === 'evidence_files' && s.table?.columns.map(c => c.role).join() === 'proof_row,file,kind,sha256,steps'), 'U6b: EVIDENCE declares the evidence-files table with its five column roles');
  assert(fullTemplateCheck(shipped6b, effectiveModes(shipped6b, undefined)).problems.length === 0 && shortCheckProblems(shipped6b).length === 0, 'U6b: T-checks (T2, T6, T7, T10) pass on the shipped set with the new section and body file');
  const bodyProblems = (edit: (d: string) => void): string[] => {
    const s = loadTemplateSet(copy(edit), 'project').set as TemplateSet;
    return checkTemplateSet(s, s.set.modes).problems.map(formatProblem);
  };
  assert((shipped6b.roles.EVIDENCE.sections ?? []).find(s => s.role === 'evidence_files')?.required === false, 'U6b M5: the evidence-files section is not required (an open packet on the old text keeps linting)');
  assert(bodyProblems(d => {
    const e = json(d, 'EVIDENCE.roles.json'); const sec = e.sections.find((s: { role: string }) => s.role === 'evidence_files'); e.sections = e.sections.filter((s: { role: string }) => s.role !== 'evidence_files'); wjson(d, 'EVIDENCE.roles.json', e);
    const t = json(d, 'TODO.roles.json'); t.sections.push(sec); wjson(d, 'TODO.roles.json', t);
  }).some(p => p.startsWith('T4 TODO.roles.json: evidence_files must be declared in EVIDENCE')), 'U6b L9: evidence_files declared outside the file of evidence_table');
  assert(bodyProblems(d => wr(d, 'PR_BODY.md', rd(d, 'PR_BODY.md').replace('{{files}}', ''))).includes('T7 PR_BODY.md: slot {{files}} is declared but absent'), 'U6b T7: a body slot declared and absent');
  assert(bodyProblems(d => wr(d, 'PR_BODY.md', `${rd(d, 'PR_BODY.md')}{{ticket}}\n`)).includes('T7 PR_BODY.md: slot {{ticket}} is used but not declared'), 'U6b T7: a body slot used and undeclared');
  assert(bodyProblems(d => {
    wr(d, 'PR_BODY.md', `${rd(d, 'PR_BODY.md')}{{ticket}}\n`);
    wr(d, 'PR_BODY.roles.json', rd(d, 'PR_BODY.roles.json').replace('"files": "{{files}}"', '"files": "{{files}}", "ticket": "{{ticket}}"'));
  }).includes('T7 PR_BODY.md: slot {{ticket}} is declared but the exporter never fills it'), 'U6b T7: a body slot the exporter never fills');
  assert(bodyProblems(d => { const r = json(d, 'PR_BODY.roles.json'); delete r.embeds.link; wjson(d, 'PR_BODY.roles.json', r); }).includes('T7 PR_BODY.roles.json: embeds has no format for link'), 'U6b T7: an embed format missing');
  // EV-2 (R-6): the packet_files slot needs a block format, a list-line format and a label for each file of the set
  assert(bodyProblems(() => {}).length === 0, 'EV-2: the shipped body template (account, packet_files, files) passes T7');
  for (const key of ['packet_block', 'packet_line']) {
    assert(bodyProblems(d => { const r = json(d, 'PR_BODY.roles.json'); delete r[key]; wjson(d, 'PR_BODY.roles.json', r); }).includes(`T7 PR_BODY.roles.json: ${key} is missing (the text uses packet_files)`), `EV-2 T7: ${key} missing is named`);
  }
  assert(bodyProblems(d => { const r = json(d, 'PR_BODY.roles.json'); delete r.packet_labels.TODO; wjson(d, 'PR_BODY.roles.json', r); }).includes('T7 PR_BODY.roles.json: packet_labels has no label for TODO (the text uses packet_files)'), 'EV-2 T7: a missing label for a file of the set is named');
  assert(bodyProblems(d => { const r = json(d, 'PR_BODY.roles.json'); delete r.packet_block; delete r.packet_line; delete r.packet_labels; delete r.slots.packet_files; wjson(d, 'PR_BODY.roles.json', r); wr(d, 'PR_BODY.md', rd(d, 'PR_BODY.md').replace('{{packet_files}}', '')); }).length === 0, 'EV-2 T7: a body text that does not use packet_files needs none of the three keys');
  assert(bodyProblems(d => wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace('| Replay steps |', '| Steps |'))).some(p => p.startsWith('T2 EVIDENCE.md: table header "Replay steps"')), 'U6b T2: a declared evidence-files header missing from the text');
  assert(bodyProblems(d => wr(d, 'EVIDENCE.roles.json', rd(d, 'EVIDENCE.roles.json').replace('"role": "sha256"', '"role": "digest"'))).includes('T3 EVIDENCE.roles.json: column role "digest" is unknown'), 'U6b T3: an unknown evidence-files column role');
  const older = loadTemplateSet(copy(d => {
    const r = json(d, 'EVIDENCE.roles.json'); r.sections = r.sections.filter((s: { role: string }) => s.role !== 'evidence_files'); wjson(d, 'EVIDENCE.roles.json', r);
    wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace(/## 2b\. Evidence Files\n(?:.*\n){4}/, ''));
    const sj = json(d, 'set.json'); delete sj.pr_body; wjson(d, 'set.json', sj); unlinkSync(join(d, 'PR_BODY.md')); unlinkSync(join(d, 'PR_BODY.roles.json'));
    wr(d, 'short/EVIDENCE.md', rd(d, 'short/EVIDENCE.md').replace(/## 2b\. Evidence Files\n(?:.*\n){3}/, ''));
  }), 'project');
  assert(older.set !== null && fullTemplateCheck(older.set, effectiveModes(older.set, undefined)).problems.length === 0, 'U6b: an older project set with no files section and no body file still passes');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
// --- B7: kg pr templates init / check / show (spawned from source through tsx)
{
  const REPO = new URL('..', import.meta.url).pathname;
  const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
  const CLI = join(REPO, 'src', 'cli.ts');
  const r = makeRepo('kg-pr-tcli-');
  const env = { ...process.env, HOME: join(r.tmp, 'home'), KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '' };
  mkdirSync(join(r.tmp, 'home'), { recursive: true });
  const kgc = (args: string[]) => { const x = spawnSync(TSX, [CLI, ...args], { cwd: r.root, env, encoding: 'utf-8' }); return { status: x.status, out: x.stdout ?? '', errOut: x.stderr ?? '' }; };
  try {
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p', project_name: 'p' }));
    assert(kgc(['pr', 'templates', 'show']).status === 2, 'not adopted: kg pr templates show exits 2');
    kgc(['pr', 'setup']);
    const show = kgc(['pr', 'templates', 'show', '--json']);
    const sj = JSON.parse(show.out);
    assert(show.status === 0 && sj.source === 'shipped' && sj.name === 'company-2026-12', 'show --json: the shipped set is active', show.errOut);
    assert(/^sha256:[0-9a-f]{64}$/.test(sj.packet_template.full.roles_hash) && Object.keys(sj.packet_template).join() === 'full', 'show --json prints the template value of the one mode');
    // lint-agree-c6 R-10 / E-10: one template's full text
    const showEpic = kgc(['pr', 'templates', 'show', 'EPIC']);
    assert(showEpic.status === 0 && showEpic.out.trimEnd() === readFileSync(join(shippedTemplatesDir(), 'EPIC.md'), 'utf-8').trimEnd(), 'R-10: show EPIC prints the full EPIC template of the active set', `${showEpic.status} ${showEpic.out.slice(0, 80)}${showEpic.errOut.slice(0, 200)}`);
    const showNope = kgc(['pr', 'templates', 'show', 'NOPE']);
    assert(showNope.status === 2 && ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE'].every(n => (showNope.out + showNope.errOut).includes(n)), 'E-10: show NOPE exits 2 and lists the set\'s files', `${showNope.status} ${showNope.out}${showNope.errOut}`);
    assert(readFileSync(new URL('../docs/cli.md', import.meta.url), 'utf-8').includes('templates show <FILE>'), 'R-10: docs/cli.md names templates show <FILE>');
    assert(kgc(['pr', 'templates', 'show', '--json']).status === 0 && kgc(['pr', 'templates', 'show', '--short']).status === 0, 'R-10: --json and --short are unchanged');
    assert(kgc(['pr', 'templates', 'check']).status === 0, 'check: the shipped set passes');
    const init = kgc(['pr', 'templates', 'init']);
    assert(init.status === 0 && readdirSync(join(r.root, '.knowledge-graph', 'pr-templates')).length === 18, 'init copies the 17 files and the short folder');
    assert(kgc(['pr', 'templates', 'init']).status === 2, 'init refuses when the folder exists');
    const noForce = kgc(['pr', 'templates', 'init']);
    assert(noForce.errOut.includes('--force') && !noForce.errOut.includes('deferred'), 'init without --force names --force in its refusal', noForce.errOut);
    // R-4: --force moves the old copy aside (BR-4), prints its path, writes a fresh one
    const tdir = join(r.root, '.knowledge-graph', 'pr-templates');
    writeFileSync(join(tdir, 'MY-NOTE.md'), 'mine');
    const f1 = kgc(['pr', 'templates', 'init', '--force']);
    const asides = () => readdirSync(join(r.root, '.knowledge-graph')).filter(n => n.startsWith('pr-templates.old-'));
    assert(f1.status === 0 && asides().length === 1, 'init --force: exit 0 and one aside folder', f1.out + f1.errOut);
    assert(f1.out.includes(join('.knowledge-graph', asides()[0] ?? '?')), 'init --force prints the path of the old copy', f1.out);
    assert(existsSync(join(r.root, '.knowledge-graph', asides()[0] ?? '?', 'MY-NOTE.md')) && !existsSync(join(tdir, 'MY-NOTE.md')), 'the old copy (with the person\'s file) is kept aside, the new copy is fresh');
    assert(readdirSync(tdir).length === 18 && kgc(['pr', 'templates', 'check', '--dir', '.knowledge-graph/pr-templates']).status === 0, 'the fresh copy passes check --dir');
    const f2 = kgc(['pr', 'templates', 'init', '--force']);
    assert(f2.status === 0 && asides().length === 2, 'E-6: a second --force keeps both old copies (no name collision)', f2.out + f2.errOut);
    rmSync(tdir, { recursive: true, force: true });
    const f3 = kgc(['pr', 'templates', 'init', '--force']);
    assert(f3.status === 0 && asides().length === 2 && readdirSync(tdir).length === 18, 'E-6: --force with no copy behaves as init', f3.out + f3.errOut);
    assert(kgc(['pr', 'templates', 'init', '--nope']).status === 2, 'init: an unknown flag is a usage error');
    const k1 = kgc(['pr', 'templates', 'check']);
    assert(k1.status === 4 && k1.out.includes('K1 template: .knowledge-graph/pr-templates/'), 'check on the uncommitted folder: K1, exit 4', k1.out + k1.errOut);
    const dir = kgc(['pr', 'templates', 'check', '--dir', '.knowledge-graph/pr-templates']);
    assert(dir.status === 0, 'check --dir checks the folder as it is (no git rule)', dir.out + dir.errOut);
    writeFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'EPIC.md'), readFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'EPIC.md'), 'utf-8').replace('# Out of scope\n', ''));
    const t2 = kgc(['pr', 'templates', 'check', '--dir', '.knowledge-graph/pr-templates']);
    assert(t2.status === 4 && t2.out.includes('T2 EPIC.md: heading "# Out of scope" is declared but not in the text'), 'check --dir prints T lines, exit 4');
    assert(existsSync(join(r.root, '.knowledge-graph', 'pr-templates', 'set.json')), 'the folder stays');
  } finally { r.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
