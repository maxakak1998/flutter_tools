#!/usr/bin/env npx tsx
/**
 * kg board files and view page (packet board-files, R-1, R-2, R-5 to R-7, R-9 to R-11, E-1 to E-5, E-7): `readBoard` lists the
 * files of each bead and its packet notes; `GET /view` (through `startBoard` from `src/` on port 0) serves one packet file,
 * the Epic or a review record as a page and refuses everything else. Fixtures are real folders in a temp folder.
 * Usage: npx tsx scripts/board-view-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, readdirSync, statSync, cpSync, renameSync, readFileSync, unlinkSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { request } from 'http';
import { readBoard, chooseSet, type BoardData, type BoardBead } from '../src/board/reader.js';
import { startBoard } from '../src/board/server.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { splitBeadContent } from '../src/pr/bead.js';
import { epicText } from '../src/pr/render.js';
import { writeRecord, textHash, type ReviewRecord } from '../src/pr/agent-review.js';

process.env.KG_PUSH_NO_DEADLINE = '1';
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000; const DAY = 24 * HOUR;

const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-view-')));
mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
const projects: Record<string, { name: string; path: string; id: string }> = {};
function project(name: string): string {
  const path = join(home, 'work', name);
  for (const sub of ['sync/chunks', 'sync/edges', 'state/pr']) mkdirSync(join(path, '.knowledge-graph', sub), { recursive: true });
  projects[path] = { name, path, id: randomUUID() };
  writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects }));
  return path;
}
const kg = (p: string): string => join(p, '.knowledge-graph');
function bead(p: string, ref: string, o: { title?: string; desc?: string; status?: string; id?: string } = {}): void {
  const id = o.id ?? randomUUID(); const title = o.title ?? `Title of ${ref}`;
  writeFileSync(join(kg(p), 'sync', 'chunks', `${id}.json`), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.status ?? 'open', issue_priority: 'p2', blocked_by: [], summary: title,
    content: `${title}\n\n${o.desc ?? `Body of ${ref}`}`, tags: [], lifecycle: 'active', created_at: ago(9 * DAY), updated_at: ago(DAY), version: 1, bead_links: [],
  }));
}
function step(p: string, bead: string, pkt: string, t: string, dropped = false): void {
  const id = randomUUID();
  writeFileSync(join(kg(p), 'sync', 'chunks', `${id}.json`), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: `${bead}/${pkt}/${t}`, issue_status: 'open', issue_priority: 'p2', blocked_by: [], summary: `${t} step`, content: `${t} step`,
    tags: ['pr-step', ...(dropped ? ['pr-step-dropped'] : [])], lifecycle: 'active', created_at: ago(8 * DAY), updated_at: ago(DAY), version: 1,
  }));
}
function packet(p: string, id: string, beadRef: string, files: Record<string, string>, o: { url?: string; updated?: string } = {}): string {
  const dir = join(kg(p), 'state', 'pr', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({
    schema: 'kg-pr-packet/1', id, title: `Packet ${id}`, mode: 'full', branch: `feat/${id}`, target: 'main', bead: { ref: beadRef, version: 1, content_sha256: 'x' },
    change: { url: o.url ?? '', opened_at: o.url ? ago(2 * DAY) : '' },
    handed_over: { at: '', diff_hash: '', packet_hash: '', draft: false, ready: { at: o.url ? ago(DAY) : '', diff_hash: 'd', packet_hash: '' } },
    created_at: ago(5 * DAY), updated_at: o.updated ?? ago(HOUR),
  }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, `${name}.md`), text);
  return dir;
}
function record(p: string, kind: 'epic' | 'output', text: string, o: { status?: 'pass' | 'fail' | 'needs_review'; model?: string; at?: string; findings?: unknown[]; text?: string; reviewed?: string } = {}): void {
  writeRecord(kg(p), {
    schema: 'kg-review/1', kind, sha256: textHash(text), status: o.status ?? 'pass', model_status: o.status ?? 'pass', findings: o.findings ?? [], text: o.text ?? '', error: null,
    source: 't', runner: 'r', launcher: 'l', model: o.model ?? 'model-x', prompt_sha256: 'p', kg_version: '0', started_at: o.at ?? ago(HOUR), finished_at: o.at ?? ago(HOUR),
    ...(o.reviewed !== undefined ? { reviewed_text: o.reviewed } : {}),
  } as unknown as ReviewRecord);
}

const HOSTILE = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[a"b](https://e.com/"onmouseover="alert(1))', '[x](javascript:alert(1))',
].join('\n\n');
const OUTPUT_TEXT = '# Output\n\n## Expected Behavior\n\n| Name | Value |\n|---|---|\n| one | **1** |\n\n- bullet **bold** item\n';

// ---- fixture: the shipped set --------------------------------------------------------------------------------------
const main = project('main');
const shippedSet = chooseSet(main)!;
const epicRoles = shippedSet.roles[shippedSet.set.bead];
const epicOf = (title: string, desc: string): string => epicText(epicRoles, title, desc);
bead(main, 'm-todo');
bead(main, 'm-planned', { title: 'Hostile <img src=x onerror=1> title', desc: '## In short\nbody with `code`' });
step(main, 'm-planned', 'pk-planned', 'T-1');
const plannedDir = packet(main, 'pk-planned', 'm-planned', { OUTPUT: `${OUTPUT_TEXT}\nPlanned bead, no review of this text.\n`, TODO: HOSTILE });
bead(main, 'm-change', { title: 'Change open bead', desc: '## In short\nThe Epic text of the change.' });
const changeDir = packet(main, 'pk-change', 'm-change', { OUTPUT: OUTPUT_TEXT, TODO: '# Todo\n', EVIDENCE: '# Evidence\n', VALIDATION: '# Validation\npassed\n' }, { url: 'https://example.com/pr/1' });
bead(main, 'm-done', { status: 'closed', title: 'Done bead' });
packet(main, 'pk-done', 'm-done', { OUTPUT: OUTPUT_TEXT, TODO: '# Todo\n', EVIDENCE: '# Evidence\n' });
bead(main, 'm-nopkt');
step(main, 'm-nopkt', 'pk-b', 'T-1'); step(main, 'm-nopkt', 'pk-a', 'T-1.2'); step(main, 'm-nopkt', 'pk-a', 'T-2');
bead(main, 'm-dropped');
step(main, 'm-dropped', 'pk-d', 'T-1', true); step(main, 'm-dropped', 'pk-d', 'T-2', true);
bead(main, 'm-two');
packet(main, 'two-old', 'm-two', { OUTPUT: '# Output\n', EVIDENCE: '# Old evidence\n' }, { updated: ago(5 * DAY) });
packet(main, 'two-new', 'm-two', { OUTPUT: '# Output\n', TODO: '# Todo\n' }, { updated: ago(HOUR) });
// reviews of m-change: an old and the current Epic record, an output record with an answered finding
{
  const title = 'Change open bead'; const desc = '## In short\nThe Epic text of the change.';
  record(main, 'epic', epicOf(title, 'older description'), { status: 'fail', model: 'old-model', at: ago(3 * DAY) });
  record(main, 'epic', epicOf(title, desc), {
    status: 'needs_review', model: 'current-model', at: ago(2 * HOUR), text: '## Verdict\nThe reviewer says <b>so</b>.', reviewed: epicOf(title, desc),
    findings: [{ severity: 'medium', title: 'A gap in AC-1', evidence: 'the text says X', expected: 'Y', actual: 'Z', answer: 'The author answered with a reason' }],
  });
  record(main, 'output', OUTPUT_TEXT, { status: 'pass', model: 'output-model', at: ago(HOUR), text: 'Output looks fine', reviewed: OUTPUT_TEXT,
    findings: [{ severity: 'low', title: 'Two places', evidence: 'the first place\nthe second place', expected: 'Y', actual: 'Z' }] });
}

// ---- the project's own set (SPEC instead of OUTPUT), and a project whose set has problems --------------------------------
const own = project('own');
cpSync(shippedTemplatesDir(), join(kg(own), 'pr-templates'), { recursive: true });
{
  const t = join(kg(own), 'pr-templates');
  renameSync(join(t, 'OUTPUT.md'), join(t, 'SPEC.md')); renameSync(join(t, 'OUTPUT.roles.json'), join(t, 'SPEC.roles.json'));
  for (const f of ['set.json', 'SPEC.roles.json', 'PR_BODY.roles.json']) writeFileSync(join(t, f), readFileSync(join(t, f), 'utf-8').replace(/"OUTPUT"/g, '"SPEC"'));
}
bead(own, 'o-1', { title: 'Own set bead' });
const ownDir = packet(own, 'pk-own', 'o-1', { SPEC: '# Spec\nown names\n', TODO: '# Todo\n', OUTPUT: 'PLANTED-OUTPUT-IN-OWN' });
const broken = project('broken');
mkdirSync(join(kg(broken), 'pr-templates'), { recursive: true });
writeFileSync(join(kg(broken), 'pr-templates', 'set.json'), '{ not json');
bead(broken, 'b-1', { title: 'Broken set bead', desc: 'The stored text of a bead whose set is broken.' });
packet(broken, 'pk-b1', 'b-1', { OUTPUT: '# Output\nsecret of broken\n' });

// ---- pending approval records (packet board-approval-link) --------------------------------------------------------------
function approval(p: string, id: string, kind: string, beadRef: string, pkt: string, text: string): void {
  mkdirSync(join(kg(p), 'state', 'approvals'), { recursive: true });
  writeFileSync(join(kg(p), 'state', 'approvals', `${id}.json`), JSON.stringify({
    schema: 'kg-approval/1', id, kind, work: pkt, subject: { hash: 'sha256:x', text }, bead: beadRef, packet: pkt, asked_by: 's', asked_at: ago(HOUR), status: 'pending', reason: '', via: '', answered_at: '', replaced_by: '',
  }));
}
const appr = project('appr');
const EDIT_ID = randomUUID();
const LONG_DESC = `${'A line of the long Epic.\n\n'.repeat(1000)}LAST-LINE-OF-THE-LONG-EPIC`;
bead(appr, 'a-long', { desc: LONG_DESC });
bead(appr, 'a-edit', { desc: 'Text before the edit', id: EDIT_ID });
bead(appr, 'a-pkt');
packet(appr, 'pk-a', 'a-pkt', { OUTPUT: '# Output of appr\n', ACCOUNT: '# Account of appr\n' });
approval(appr, '0000a001', 'epic', 'a-long', '', `Title of a-long\n\n${LONG_DESC}`.slice(0, 20_000));
approval(appr, '0000a002', 'epic', 'a-edit', '', 'Text before the edit');
approval(appr, '0000a003', 'output', 'a-pkt', 'pk-a', 'asked output');
approval(appr, '0000a004', 'handover', 'a-pkt', 'pk-a', 'asked handover');
bead(appr, 'a-edit', { desc: 'Text after the edit', id: EDIT_ID });
const appr2 = project('appr2');
bead(appr2, 'a-pkt');
packet(appr2, 'pk-a', 'a-pkt', { OUTPUT: '# Output of appr2\n' });
approval(appr2, '0000a005', 'output', 'a-pkt', 'pk-a', 'asked output of appr2');

// planted files outside any packet folder
writeFileSync(join(kg(main), 'state', 'pr', 'SECRET.md'), 'PLANTED-SECRET-TEXT');
writeFileSync(join(home, 'OUTSIDE.md'), 'PLANTED-OUTSIDE-TEXT');
// a project folder that is NOT in the registry, shaped like a project
const unreg = join(home, 'work', 'unreg');
mkdirSync(join(unreg, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });

const byRef = (d: BoardData, folder: string, ref: string): BoardBead => d.beads.find(b => b.folder === folder && b.ref === ref)!;
const namesOf = (b: BoardBead | undefined): string[] => (b?.files ?? []).map(f => f.name);
const presentOf = (b: BoardBead | undefined): boolean[] => (b?.files ?? []).map(f => f.present);
const LINE = (n: string): string => `Packet ${n}: its files are on the machine that built it.`;

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers }, res => {
      let body = ''; res.setEncoding('utf-8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject); req.end();
  });
}
const view = (port: number, folder: string, ref: string, file: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> =>
  get(port, `/view?${new URLSearchParams({ folder, ref, file }).toString()}`);

function snapshot(root: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const f = join(d, n); const st = statSync(f);
      if (st.isDirectory()) walk(f); else out.push(`${relative(root, f)}:${st.size}:${st.mtimeMs}`);
    }
  };
  walk(root);
  return out.join('\n');
}

async function run(): Promise<void> {
  const data = await readBoard({ home, now: NOW });

  console.error('R-1 files of each bead');
  eq(namesOf(byRef(data, main, 'm-todo')), ['EPIC'], 'To do bead, no packet here: the Epic only');
  eq((byRef(data, main, 'm-todo')?.files ?? []).map(f => [f.label, f.present]), [['Epic', true]], 'the Epic reads "Epic" and is present');
  eq(namesOf(byRef(data, main, 'm-planned')), ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE', 'VALIDATION'], 'Planned: the set\'s names in order, validation last');
  eq(presentOf(byRef(data, main, 'm-planned')), [true, true, true, false, false], 'present only for files that exist');
  eq((byRef(data, main, 'm-planned')?.files ?? []).map(f => f.label), ['Epic', 'Output contract', 'Task file', 'Proof file', 'Validation'], 'labels');
  eq(presentOf(byRef(data, main, 'm-change')), [true, true, true, true, true], 'Change open: every file present');
  assert(byRef(data, main, 'm-change')?.stage === 'change_open', 'm-change is Change open');
  assert(byRef(data, main, 'm-done')?.stage === 'closed' && namesOf(byRef(data, main, 'm-done')).length === 5 && presentOf(byRef(data, main, 'm-done'))[1] === true, 'Done bead lists the files of its packet folder');
  assert(typeof byRef(data, main, 'm-planned')?.review_links === 'boolean' && byRef(data, main, 'm-planned').review_links === true, 'review_links is true for the shipped set');

  console.error('E-3 two packets: the one the Packet section shows');
  eq(presentOf(byRef(data, main, 'm-two')), [true, true, true, false, false], 'files of the newer packet (TODO, no EVIDENCE)');
  assert(byRef(data, main, 'm-two')?.packet?.id === 'two-new', 'the Packet section shows the same packet');

  console.error('R-2 packet notes, E-4');
  eq(byRef(data, main, 'm-todo')?.packet_notes, ['No packet yet.'], 'no packet and no step beads');
  eq(byRef(data, main, 'm-nopkt')?.packet_notes, [LINE('pk-a'), LINE('pk-b')], 'step beads name two packets: one line each, in name order');
  eq(byRef(data, main, 'm-dropped')?.packet_notes, ['Packet pk-d was dropped.'], 'every step bead dropped: "was dropped"');
  eq(byRef(data, main, 'm-planned')?.packet_notes, [], 'a packet folder here: no note lines');
  eq(namesOf(byRef(data, main, 'm-nopkt')), ['EPIC'], 'no packet folder: the Epic only');

  console.error('E-1 own set, E-2 broken set');
  eq(namesOf(byRef(data, own, 'o-1')), ['EPIC', 'SPEC', 'TODO', 'EVIDENCE', 'VALIDATION'], 'own set lists its own names');
  eq(presentOf(byRef(data, own, 'o-1')), [true, true, true, false, false], 'own set: present flags (a planted OUTPUT.md is not listed)');
  eq(namesOf(byRef(data, broken, 'b-1')), ['EPIC'], 'broken set: the Epic only');
  assert(byRef(data, broken, 'b-1')?.review_links === false, 'broken set: review_links false');

  const srv = await startBoard({ port: 0, home });
  const port = srv.port;
  const pages: string[] = [];
  try {
    console.error('R-5 a present file');
    const out = await view(port, main, 'm-change', 'OUTPUT');
    pages.push(out.body);
    assert(out.status === 200 && /<table/.test(out.body) && /<strong>1<\/strong>/.test(out.body) && /<h2>Expected Behavior<\/h2>/.test(out.body), '200 with the rendered text', out.body.slice(0, 300));
    assert(out.body.includes('main') && out.body.includes('m-change') && out.body.includes('Change open bead') && out.body.includes('Output contract') && out.body.includes(changeDir), 'header: project, bead, title, label, where it was read from');
    eq([out.headers['content-type'], out.headers['content-security-policy'], out.headers['x-content-type-options'], out.headers['referrer-policy'], out.headers['cache-control']],
      ['text/html; charset=utf-8', "default-src 'none'; style-src 'unsafe-inline'", 'nosniff', 'no-referrer', 'no-store'], 'the five headers');
    writeFileSync(join(changeDir, 'OUTPUT.md'), '# Changed on disk\n');
    const again = await view(port, main, 'm-change', 'OUTPUT');
    assert(/<h1>Changed on disk<\/h1>/.test(again.body) && !/<table/.test(again.body), 'after the file changes the next answer shows the new text');
    writeFileSync(join(changeDir, 'OUTPUT.md'), OUTPUT_TEXT);

    console.error('R-6 the Epic page');
    const epic = await view(port, main, 'm-change', 'EPIC');
    pages.push(epic.body);
    assert(epic.status === 200 && epic.body.includes('The Epic text of the change.') && /<h2>In short<\/h2>/.test(epic.body) && epic.body.includes('bead text in'), 'Epic page: the bead text, rendered', epic.body.slice(0, 300));
    const noPkt = await view(port, main, 'm-nopkt', 'EPIC');
    assert(noPkt.status === 200 && noPkt.body.includes('Body of m-nopkt'), 'Epic page of a bead with no packet folder');
    const brokenEpic = await view(port, broken, 'b-1', 'EPIC');
    assert(brokenEpic.status === 200 && brokenEpic.body.includes('Broken set bead') && brokenEpic.body.includes('The stored text of a bead whose set is broken.'), 'broken set: the Epic page is the stored text');
    const ownSpec = await view(port, own, 'o-1', 'SPEC');
    assert(ownSpec.status === 200 && ownSpec.body.includes('own names') && ownSpec.body.includes(ownDir), 'own set: its SPEC file is served');

    console.error('R-7 the review page');
    const er = await view(port, main, 'm-change', 'epic-review');
    pages.push(er.body);
    assert(er.status === 200 && er.body.includes('needs review') && er.body.includes('current-model') && !er.body.includes('old-model'), 'Epic review: the current record, not the older one', er.body.slice(0, 400));
    assert(er.body.includes('A gap in AC-1') && er.body.includes('medium') && er.body.includes('the text says X') && er.body.includes('Answer: The author answered with a reason'), 'the finding with its severity, evidence and the author answer');
    assert(er.body.includes('2026-12-16T10:00:00.000Z') && /The reviewer says &lt;b&gt;so&lt;\/b&gt;/.test(er.body) && er.body.includes('<h2>Verdict</h2>') && er.body.includes('The Epic text of the change.'), 'finished_at, the reviewer text (escaped) and the text it judged');
    const or = await view(port, main, 'm-change', 'output-review');
    pages.push(or.body);
    assert(or.status === 200 && or.body.includes('passed') && or.body.includes('output-model') && or.body.includes('Output looks fine'), 'output review page');
    assert(or.body.includes('the first place') && or.body.includes('the second place'), 'R-3: a finding with two evidence lines shows both (knowle-5grc3ck)');
    const none = await view(port, main, 'm-planned', 'epic-review');
    assert(none.status === 200 && none.body.includes('No review of this text on this machine.'), 'no record: the line, status 200');
    const noneOut = await view(port, main, 'm-planned', 'output-review');
    assert(noneOut.status === 200 && noneOut.body.includes('No review of this text on this machine.'), 'no output record: the line');

    console.error('R-9 markup of every page');
    const planned = await view(port, main, 'm-planned', 'TODO');
    pages.push(planned.body);
    assert(planned.status === 200 && planned.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'hostile file renders as text');
    const hostileTitle = await view(port, main, 'm-planned', 'EPIC');
    pages.push(hostileTitle.body);
    for (const body of pages) {
      assert(!/<script/i.test(body), 'no <script tag');
      assert(!/<[a-z][^>]*\ssrc=/i.test(body), 'no tag with a src attribute');
      assert(!/<[a-z][^>]*\son[a-z]+=/i.test(body), 'no event attribute');
      const hrefs = [...body.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map(m => m[1]);
      assert(hrefs.every(h => /^https?:\/\//.test(h)), 'every href is http(s)', hrefs.join('|'));
    }
    assert(planned.body.includes('[x](javascript:alert(1))') && !/<a\s/.test(planned.body.replace(/<a\s[^>]*href="https:\/\/e\.com[^>]*>/g, '')), 'a javascript link stays text');

    console.error('R-10 refusals');
    const refused = async (name: string, r: Promise<{ status: number; body: string }>, line: string): Promise<void> => {
      const x = await r;
      assert(x.status === 404 && x.body.includes(line) && !/PLANTED|secret of broken|own names/.test(x.body), name, `${x.status} ${x.body.slice(0, 200)}`);
    };
    await refused('unknown folder', view(port, unreg, 'x', 'EPIC'), 'not found: no such project');
    await refused('a folder with `..`', view(port, `${main}/../main`, 'm-todo', 'EPIC'), 'not found: no such project');
    await refused('no folder at all', get(port, '/view?ref=m-todo&file=EPIC'), 'not found: no such project');
    await refused('unknown bead', view(port, main, 'no-such-bead', 'EPIC'), 'not found: no such bead in this project');
    await refused('a ref with `..`', view(port, main, '../../..', 'EPIC'), 'not found: no such bead in this project');
    const noFile = 'not found: no such file in this packet';
    for (const name of ['../OUTPUT', '..%2FOUTPUT', 'OUTPUT.md', 'packet', 'packet.json', '', '/etc/passwd', '../../../../OUTSIDE', '../SECRET', 'output', 'runs/x', 'EPIC.md']) {
      const q = name.includes('%') ? get(port, `/view?folder=${encodeURIComponent(main)}&ref=m-planned&file=${name}`) : view(port, main, 'm-planned', name);
      await refused(`name "${name}"`, q, noFile);
    }
    await refused('a name outside the own set (OUTPUT.md planted in the folder)', view(port, own, 'o-1', 'OUTPUT'), noFile);
    await refused('broken set: a packet file', view(port, broken, 'b-1', 'OUTPUT'), noFile);
    await refused('broken set: epic-review', view(port, broken, 'b-1', 'epic-review'), noFile);
    await refused('broken set: output-review', view(port, broken, 'b-1', 'output-review'), noFile);
    await refused('no packet folder here', view(port, main, 'm-nopkt', 'OUTPUT'), 'not found: the packet folder of this bead is not on this machine');
    await refused('a file not written yet', view(port, main, 'm-planned', 'EVIDENCE'), 'not found: Proof file is not written yet');
    console.error('E-5 a file removed after the panel read');
    unlinkSync(join(plannedDir, 'TODO.md'));
    await refused('removed between panel read and click', view(port, main, 'm-planned', 'TODO'), 'not found: Task file is not written yet');

    console.error('E-7 Host and Origin');
    const badHost = await get(port, `/view?${new URLSearchParams({ folder: main, ref: 'm-change', file: 'OUTPUT' })}`, { Host: 'evil.example' });
    assert(badHost.status === 403 && !badHost.body.includes('Expected Behavior'), 'a foreign Host gets 403 and no file');
    const badOrigin = await get(port, `/view?${new URLSearchParams({ folder: main, ref: 'm-change', file: 'OUTPUT' })}`, { Origin: 'http://evil.example' });
    assert(badOrigin.status === 403 && !badOrigin.body.includes('Expected Behavior'), 'a foreign Origin gets 403 and no file');

    console.error('approval-link: each row opens its files (packet board-approval-link)');
    const rows = (await readBoard({ home, now: NOW })).waiting.filter(r => r.kind === 'approval');
    const row = (id: string): (typeof rows)[number] => rows.find(r => r.id === id)!;
    const namesIn = (id: string): string[] => ((row(id).approval as { files?: { name: string; present: boolean }[] }).files ?? []).filter(x => x.present).map(x => x.name);
    /** Open every entry with a file of a row; `want` is the text each page must hold, by file name. */
    const opens = async (id: string, check: string, want: Record<string, string>): Promise<void> => {
      const r = row(id);
      const bad: string[] = [];
      for (const name of namesIn(id)) {
        const x = await view(port, r.folder, r.ref!, name);
        if (x.status !== 200 || !x.body.includes(want[name] ?? 'NO-SUCH-TEXT')) bad.push(`${name} ${x.status}`);
      }
      assert(JSON.stringify(namesIn(id)) === JSON.stringify(Object.keys(want)) && bad.length === 0, check, `entries ${namesIn(id).join()} | bad: ${bad.join()}`);
    };
    assert(!row('0000a001').approval!.text.includes('LAST-LINE-OF-THE-LONG-EPIC'), 'approval-link E-1: the record text of the long Epic is cut');
    await opens('0000a001', 'approval-link E-1: the Epic page of the long Epic holds its last line', { EPIC: 'LAST-LINE-OF-THE-LONG-EPIC' });
    await opens('0000a002', 'approval-link E-2: the page shows the edited text', { EPIC: 'Text after the edit' });
    assert(row('0000a002').approval!.text === 'Text before the edit', 'approval-link E-2: the row keeps the text of the question');
    await opens('0000a003', 'approval-link R-7: each entry of the output row opens', { EPIC: 'Body of a-pkt', OUTPUT: 'Output of appr' });
    await opens('0000a004', 'approval-link R-7: each entry of the handover row opens, the account included', { EPIC: 'Body of a-pkt', OUTPUT: 'Output of appr', ACCOUNT: 'Account of appr' });
    await opens('0000a005', 'approval-link E-9: the row of the second project shows its own text', { EPIC: 'Body of a-pkt', OUTPUT: 'Output of appr2' });

    console.error('approval-link: the account page and its refusals');
    const acc = await view(port, appr, 'a-pkt', 'ACCOUNT');
    assert(acc.status === 200 && acc.body.includes('Account of appr') && acc.body.includes('<strong>Account</strong>'), 'approval-link R-7: the account page answers 200', `${acc.status} ${acc.body.slice(0, 200)}`);
    await refused('approval-link E-10: a packet with no account', view(port, appr2, 'a-pkt', 'ACCOUNT'), 'not found: Account is not written yet');
    for (const name of ['ACCOUNT.md', '../ACCOUNT']) await refused(`approval-link E-10: name "${name}"`, view(port, appr, 'a-pkt', name), noFile);
    await refused('approval-link R-7: broken set: the account', view(port, broken, 'b-1', 'ACCOUNT'), noFile);
    assert(!namesOf(byRef(data, appr, 'a-pkt')).includes('ACCOUNT'), 'approval-link R-7: the bead panel does not list the account');

    console.error('R-11 nothing is written');
    const before = snapshot(home);
    for (let i = 0; i < 25; i++) {
      await view(port, main, 'm-change', ['EPIC', 'OUTPUT', 'epic-review', 'output-review', 'VALIDATION'][i % 5]);
      await view(port, appr, 'a-pkt', 'ACCOUNT');
      await get(port, '/api/board');
    }
    eq(snapshot(home), before, '50 answers leave every file with the same size and modification time, and add none');
  } finally { await srv.close(); }

  rmSync(home, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch(e => { console.error(e); rmSync(home, { recursive: true, force: true }); process.exit(1); });
