#!/usr/bin/env npx tsx
/**
 * A knowledge_query answer fits what a session reads inline (bead knowle-zgpp0ie). Each check line starts with its requirement (R)
 * or edge case (E) id. A temp daemon with scripts/fake-ollama.ts and a real MCP session (`cli.js serve`): each question goes to
 * both, the daemon's answer is what `kg query` and the hooks get. Needs `npm run build`; no Ollama.
 * Run: npx tsx scripts/query-answer-test.ts
 */
import { spawn } from 'child_process';
import { createInterface } from 'readline';
import { mkdirSync, realpathSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { fakeVector, type FakeOllamaControl } from './fake-ollama.js';
import { tempDir, track } from './fixtures/test-cleanup.js';

/** Claude Code moves an answer over 50,000 characters to a file (its MCP documentation, "Character limit for text results"); 1,000 are for a notice. */
const ANSWER_MAX = 49_000;
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

interface Chunk { id: string; content: string; metadata: { category: string; summary: string }; issue_ref?: string; status?: string }
interface Answer { chunks: Chunk[]; total: number; governing_rules: Array<{ content: string }>; left_out?: number }

const words = (n: number, seed: string): string => `${seed} `.repeat(Math.ceil(n / (seed.length + 1))).slice(0, n - 1) + '.';
const beads = (a: Answer): Chunk[] => a.chunks.filter(c => c.metadata.category === 'issue');
const ids = (a: Answer): string => a.chunks.map(c => c.id).join(' ');

/**
 * A project with its own database, its temp daemon and one real session. Each database of this test holds at most the 50 chunks
 * a search looks at: with more, the index (it is approximate) leaves out others from one run to the next, and a check on what a
 * search finds fails by chance. The one of E-7 holds more on purpose, and only its two chunks with a fixed place are checked.
 */
async function open(name: string, control: FakeOllamaControl) {
  const root = join(realpathSync(tempDir(`kg-query-${name}-`)), 'project');
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: randomUUID(), project_name: `kg${name}` }) + '\n');
  const daemon = await startTempDaemon(root, control);
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: `query-${name}-session`, CLAUDE_PROJECT_DIR: '' };
  const child = track(spawn(process.execPath, [CLI, 'serve'], { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] }));
  const waiting = new Map<number, (m: any) => void>();
  createInterface({ input: child.stdout }).on('line', l => { try { const m = JSON.parse(l); waiting.get(m.id)?.(m); } catch { /* not a message */ } });
  let n = 0;
  const request = (method: string, params: unknown): Promise<any> => new Promise(done => {
    const id = ++n;
    waiting.set(id, done);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  /** One question, asked by the session and straight to the daemon. */
  const ask = async (query: string, filters: Record<string, unknown> = {}): Promise<{ text: string; session: Answer; daemon: Answer }> => {
    const res = await request('tools/call', { name: 'knowledge_query', arguments: { query, filters } });
    const text: string = res.result.content[0].text;
    return { text, session: JSON.parse(text).data, daemon: await daemon.rpc('knowledge_query', { query, filters }) as Answer };
  };
  const close = async (): Promise<void> => { child.kill('SIGTERM'); await daemon.stop(); };
  return { root, env, daemon, request, ask, close };
}

/** A bead text with a short "In short" part and a long body. */
const epic = (i: number): string => `# In short\n${words(400, `epic${i} text`)}\n# Problem\n${words(12_000, `epic${i} body`)}`;

async function main(): Promise<void> {
  const control: FakeOllamaControl = {};
  const { root, env, daemon, request, ask, close } = await open('answer', control);
  try {
    const decide = (i: number, length: number): Promise<unknown> => daemon.rpc('decision_record', {
      content: `Decision ${i}: ${words(length, `choice${i} holds`)}`, summary: `Decision ${i} of the answer test`, domain: 'answers', keywords: ['answer', `choice${i}`], work: ['none'],
    });

    // 5 beads and 20 decisions
    const refs: string[] = [];
    for (let i = 0; i < 4; i++) refs.push((await daemon.rpc('issue_create', { title: `Answer bead ${i}`, description: epic(i), keywords: ['answer', `epic${i}`] }) as { issue_ref: string }).issue_ref);
    const small = (await daemon.rpc('issue_create', { title: 'Answer bead small', description: 'A short bead.', keywords: ['answer', 'small'] }) as { issue_ref: string }).issue_ref;
    await daemon.rpc('issue_update', { issue_ref: refs[0], status: 'in_progress' });
    for (let i = 0; i < 20; i++) await decide(i, 1_000);

    const usual = await ask('question about the answer');
    assert(usual.text.length <= ANSWER_MAX, 'R-1 the default answer fits', `${usual.text.length} characters`);
    assert(!usual.text.includes('\n'), 'R-6 the answer has no line breaks between its fields');
    assert(usual.session.chunks.length === 25 && usual.session.total === 25 && !('left_out' in usual.session), 'R-4 nothing is left out when all fits', JSON.stringify([usual.session.chunks.length, usual.session.left_out]));
    const first = beads(usual.session).find(c => c.metadata.summary === 'Answer bead 0');
    const short = epic(0).slice(0, 700);
    assert(first?.content === `${short}… [700 of ${epic(0).length} characters, the rest: issue_show ${refs[0]}]`, 'R-2 a bead comes with the start of its text and where the rest is', first?.content.slice(-90));
    assert(first?.issue_ref === refs[0] && first?.status === 'in_progress', 'R-2 a bead names its ref and status', JSON.stringify([first?.issue_ref, first?.status]));
    const whole = beads(usual.session).find(c => c.metadata.summary === 'Answer bead small');
    assert(whole?.content === 'A short bead.' && whole.issue_ref === small && whole.status === 'open', 'E-1 a bead with a short text comes whole', JSON.stringify(whole?.content));
    const decisions = usual.session.chunks.filter(c => c.metadata.category === 'decision');
    assert(decisions.length === 20 && decisions.every(c => c.content === usual.daemon.chunks.find(d => d.id === c.id)?.content && !('issue_ref' in c)), 'R-3 a decision keeps its full text', String(decisions.length));
    assert(ids(usual.session) === ids(usual.daemon), 'R-4 the order is the order of the search');
    assert(beads(usual.daemon).length === 5 && beads(usual.daemon).filter(c => c.content.length > 12_000).length === 4, 'R-5 the daemon answers with the whole bead', JSON.stringify(beads(usual.daemon).map(c => c.content.length)));

    // the two other places where a person sees a search
    const web = await (await fetch(`${daemon.url}/api/search?q=${encodeURIComponent('question about the answer')}&limit=25`)).json() as Answer;
    assert(ids(web) === ids(usual.daemon) && web.chunks.every((c, i) => c.content === usual.daemon.chunks[i].content), 'R-5 the web page gets the whole chunks in the same order', String(web.chunks?.length));
    const cli = track(spawn(process.execPath, [CLI, 'query', 'question', 'about', 'the', 'answer'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] }));
    let printed = '';
    for await (const x of cli.stdout) printed += String(x);
    assert(usual.daemon.chunks.every(c => printed.includes(c.metadata.summary) && printed.includes(c.content.slice(0, 120))), 'R-5 kg query prints the title and the first 120 characters of each whole chunk', printed.slice(0, 200));

    const tool = (await request('tools/list', {})).result.tools.find((t: { name: string }) => t.name === 'knowledge_query');
    assert(['issue_ref', 'status', 'issue_show', 'left_out'].every(w => tool.description.includes(w)), 'R-7 the tool description names the fields of a bead, issue_show and left_out');

    const none = await ask('question about the answer', { domain: 'no-such-domain' });
    assert(none.session.chunks.length === 0 && none.session.total === 0 && none.session.governing_rules.length === 0 && !('left_out' in none.session), 'E-5 a search that finds nothing gives an empty list and no left_out', none.text.slice(0, 200));

    const onlyBeads = await ask('question about the answer', { category: 'issue' });
    assert(beads(onlyBeads.session).length === 5 && beads(onlyBeads.session).every(c => c.content.length < 800), 'E-2 a search for beads gives the same short form', JSON.stringify(beads(onlyBeads.session).map(c => c.content.length)));

    // more long decisions than one answer holds
    for (let i = 100; i < 122; i++) await decide(i, 3_000);
    const wide = await ask('question about the answer', { category: 'decision', limit: 40 });
    const kept = wide.session.chunks.length;
    assert(wide.text.length <= ANSWER_MAX && wide.text.length > ANSWER_MAX - 5_000, 'R-4 a larger answer is filled up to the limit', `${wide.text.length} characters`);
    assert(kept < 40 && wide.session.left_out === 40 - kept && wide.session.total === 40, 'R-4 it says how many results are left out', JSON.stringify([kept, wide.session.left_out, wide.session.total]));
    assert(ids(wide.daemon).startsWith(ids(wide.session)) && wide.daemon.chunks.length === 40, 'R-4 the results left out are the lowest-ranked ones');

    // a rule tied to a result that is left out
    const last = wide.daemon.chunks[39].id;
    const ruleText = `Rule text ${words(4_900, 'rule holds')}`;
    const rule = await daemon.rpc('knowledge_store', { content: ruleText, metadata: { summary: 'The answer rule', keywords: ['rule'], domain: 'answers', category: 'rule', importance: 'high' } }) as { id: string };
    await daemon.rpc('knowledge_link', { source_id: rule.id, target_id: last, relation: 'constrains' });
    const ruled = await ask('question about the answer', { category: 'decision', limit: 40 });
    assert(ruled.session.governing_rules.length === 1 && ruled.session.governing_rules[0].content === ruleText, 'R-3 a governing rule keeps its full text', JSON.stringify(ruled.session.governing_rules).slice(0, 120));
    assert(ruled.text.length <= ANSWER_MAX && !ruled.session.chunks.some(c => c.id === last) && ruled.session.left_out === 40 - ruled.session.chunks.length, 'E-4 the rule counts towards the limit and stays when its result is left out', JSON.stringify([ruled.text.length, ruled.session.chunks.length, ruled.session.left_out]));

    control.failEmbed = true; // the search falls back to keywords
    const byWord = await ask('epic3 answer');
    const hit = beads(byWord.session).find(c => c.metadata.summary === 'Answer bead 3');
    assert(byWord.text.length <= ANSWER_MAX && hit?.issue_ref === refs[3] && hit.status === 'open' && hit.content.endsWith(`issue_show ${refs[3]}]`), 'E-3 the keyword search gives the same form', JSON.stringify([byWord.text.length, hit?.issue_ref, hit?.content.slice(-60)]));
    control.failEmbed = false;

    // a bead that only a link brings in: its vector is the opposite of the question's and 52 chunks are nearer, so it is no vector hit
    const linkQuestion = 'what does the link bring';
    const toQuestion = fakeVector(linkQuestion);
    const link = await open('link', { vectorFor: t => t === linkQuestion || t.startsWith('The linked choice') ? toQuestion : t.startsWith('Answer bead far') ? toQuestion.map(v => -v) : undefined });
    try {
      const far = (await link.daemon.rpc('issue_create', { title: 'Answer bead far', description: epic(2), keywords: ['far'] }) as { issue_ref: string }).issue_ref;
      const found = await link.daemon.rpc('decision_record', {
        content: 'The linked choice holds.', summary: 'The linked choice', domain: 'linked', keywords: ['linked'], work: ['none'],
      }) as { id: string };
      await link.daemon.rpc('issue_link', { issue_ref: far, chunk_id: found.id });
      for (let i = 0; i < 51; i++) await link.daemon.rpc('decision_record', { content: `Near choice ${i} holds.`, summary: `Near choice ${i}`, domain: 'near', keywords: ['near'], work: ['none'] });
      const linked = await link.ask(linkQuestion);
      const own = linked.daemon.chunks.find(c => c.metadata.summary === 'Answer bead far') as (Chunk & { similarity?: number }) | undefined;
      const via = beads(linked.session).find(c => c.metadata.summary === 'Answer bead far');
      assert(own !== undefined && own.similarity === undefined && via?.issue_ref === far && via.status === 'open' && via.content === `${epic(2).slice(0, 700)}… [700 of ${epic(2).length} characters, the rest: issue_show ${far}]`,
        'E-7 a bead that a link brings in has ref, status and the short form', JSON.stringify([own?.similarity, via?.issue_ref, via?.status, via?.content.length]));
    } finally {
      await link.close();
    }

    // more beads than one answer holds, in a database of their own
    const crowd = await open('beads', {});
    let many: Awaited<ReturnType<typeof ask>>;
    try {
      for (let i = 100; i < 142; i++) await crowd.daemon.rpc('issue_create', { title: `Answer bead ${i} ${words(150, 'long title')}`, description: epic(i), keywords: ['answer', `epic${i}`] });
      many = await crowd.ask('which of the many beads', { category: 'issue', limit: 40 });
    } finally {
      await crowd.close();
    }
    const held = many.session.chunks.length;
    assert(many.text.length <= ANSWER_MAX && many.daemon.chunks.length === 40 && held < 40 && many.session.left_out === 40 - held && many.session.total === 40 && beads(many.session).every(c => c.issue_ref !== undefined && c.content.length < 800),
      'E-2 a search for more beads than fit keeps the limit and counts the rest', JSON.stringify([many.text.length, held, many.session.left_out, many.session.total]));

    // the rest of a bead: issue_show gives its text once (bead knowle-rf5ywx3)
    const show = async (ref: string): Promise<string> => (await request('tools/call', { name: 'issue_show', arguments: { issue_ref: ref } })).result.content[0].text;
    const shownText = await show(refs[0]);
    const shown = JSON.parse(shownText).data.issue;
    const inside = (await daemon.rpc('issue_show', { issue_ref: refs[0] }) as { issue: { content: string; description: string } }).issue;
    assert(shown.title === 'Answer bead 0' && shown.description === epic(0) && !('content' in shown), 'SL R-1 E-2 issue_show: the title and the whole text, once', JSON.stringify(Object.keys(shown)));
    assert(shownText.length < epic(0).length + 3_000, 'SL R-1 issue_show: the answer is as long as one text and the other fields', `${shownText.length} characters`);
    const long = words(30_000, 'long text');
    const longText = await show((await daemon.rpc('issue_create', { title: 'Answer bead long', description: long, keywords: ['long'] }) as { issue_ref: string }).issue_ref);
    assert(longText.length < 50_000 && JSON.parse(longText).data.issue.description === long, 'SL R-11 issue_show: the longest description fits', `${longText.length} characters`);
    const escaped = '"'.repeat(15_000) + words(15_000, 'half text');
    const escapedText = await show((await daemon.rpc('issue_create', { title: 'Answer bead escaped', description: escaped, keywords: ['escaped'] }) as { issue_ref: string }).issue_ref);
    assert(escapedText.length < 50_000 && JSON.parse(escapedText).data.issue.description === escaped, 'SL R-11 issue_show: the longest description fits when half of it is quotes', `${escapedText.length} characters`);
    const step = words(400, 'step text');
    await daemon.rpc('issue_steps_sync', { epic_ref: refs[0], packet_id: 'pkt', steps: [{ tid: 'T-1.1', text: step, phase: 1, done: false }, { tid: 'T-1.2', text: 'short', phase: 1, done: false }] });
    type Shown = { title: string; description: string; content?: string };
    const shownOf = async (ref: string): Promise<Shown> => JSON.parse(await show(ref)).data.issue;
    const stepOf = (tid: string): Promise<Shown> => shownOf(`${refs[0]}/pkt/${tid}`);
    const longStep = await stepOf('T-1.1'), shortStep = await stepOf('T-1.2');
    assert(longStep.title === `T-1.1 ${step}` && !('content' in longStep), 'SL R-1 E-9 issue_show: a long step comes with its whole line, once', JSON.stringify(longStep).slice(0, 200));
    assert(shortStep.title === 'T-1.2 short' && !('content' in shortStep), 'SL R-1 E-9 issue_show: a short step gives its line once', JSON.stringify(shortStep).slice(0, 200));
    const title = words(250, 'long title'), body = 'The body of a task with a long title.';
    const titledRef = (await daemon.rpc('issue_create', { title, description: body, keywords: ['titled'] }) as { issue_ref: string }).issue_ref;
    const titled = await shownOf(titledRef);
    assert(titled.title === title && titled.description === body && !('content' in titled), 'SL R-1 E-20 issue_show: a title of 250 characters comes whole', JSON.stringify(titled).slice(0, 400));
    for (const [ref, it] of [[`${refs[0]}/pkt/T-1.1`, longStep], [`${refs[0]}/pkt/T-1.2`, shortStep], [titledRef, titled]] as Array<[string, Shown]>) {
      const stored = (await daemon.rpc('issue_show', { issue_ref: ref }) as { issue: { content: string } }).issue.content;
      assert(`${it.title}${it.description ? `\n\n${it.description}` : ''}` === stored, `SL R-1 issue_show: title, blank line and description are the stored text of ${ref.split('/').pop()}`, JSON.stringify(it).slice(0, 200));
    }
    assert(inside.content === `Answer bead 0\n\n${epic(0)}` && inside.description === epic(0), 'SL R-2 issue_show: the daemon still gives both fields');

    const showTool = (await request('tools/list', {})).result.tools.find((t: { name: string }) => t.name === 'issue_show');
    assert(showTool.description.includes('issue.description') && !showTool.description.includes('issue.content'), 'SL R-1 the description of issue_show names issue.description and not issue.content');

    // a daemon of an older kg: no ref and status on a bead
    try {
      const { sessionAnswer } = await import('../src/client.js') as unknown as { sessionAnswer: (r: unknown) => Answer };
      const older = { ...many.daemon, chunks: many.daemon.chunks.map(({ issue_ref: _r, status: _s, ...c }) => c) };
      const out = sessionAnswer(older);
      const size = JSON.stringify({ ok: true, data: out }).length;
      assert(size <= ANSWER_MAX && out.chunks.length > 0 && out.chunks.length < 40 && out.left_out === 40 - out.chunks.length && ids(older as Answer).startsWith(ids(out)) && out.chunks.every((c, i) => c.content === older.chunks[i].content && !c.content.includes('… [700 of ')),
        'E-6 a bead without a ref keeps its text and the lowest-ranked chunks are left out', JSON.stringify([size, out.chunks.length, out.left_out]));
    } catch (e) {
      assert(false, 'E-6 a bead without a ref keeps its text and the lowest-ranked chunks are left out', String(e));
    }
  } finally {
    await close();
  }
}

main().then(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
