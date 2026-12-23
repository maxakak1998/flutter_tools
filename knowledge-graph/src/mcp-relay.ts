/**
 * The relay (bead knowle-8w8nntq). Claude Code starts `kg serve` once per session and `install.sh` replaces the installed
 * code under it. The relay owns stdio and runs today's client (the server part, `kg serve` with KG_MCP_RELAY_PROTOCOL set)
 * as a child process. Before each request it reads the build id of the install record; when the build changed and no call
 * is in flight it restarts the server part, replays initialize + initialized, and tells Claude Code the tool list changed
 * only when it did. Newline-framed JSON-RPC; no MCP SDK. Never writes to stdout except protocol lines.
 */
import { spawn, type ChildProcess } from 'child_process';
import { installRecordPath } from './install-source.js';
import { buildId } from './stale-client.js';

export const RELAY_PROTOCOL = 1;
const ENV_PROTOCOL = 'KG_MCP_RELAY_PROTOCOL';
const ENV_HOST_PID = 'KG_MCP_HOST_PID';

const wholeNumber = (v: string | undefined): number | null => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null);

/** The relay variables of `env` (null when unset or not a whole number); both keys are deleted so children never inherit them. */
export function readRelayEnv(env: NodeJS.ProcessEnv): { protocol: number | null; hostPid: number | null } {
  const out = { protocol: wholeNumber(env[ENV_PROTOCOL]), hostPid: wholeNumber(env[ENV_HOST_PID]) };
  delete env[ENV_PROTOCOL];
  delete env[ENV_HOST_PID];
  return out;
}

type Msg = { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };

function parse(line: string): Msg | null {
  try {
    const m = JSON.parse(line);
    return m && typeof m === 'object' ? (m as Msg) : null;
  } catch { return null; }
}
const isRequest = (m: Msg | null): m is Msg & { id: string | number; method: string } => !!m && m.id !== undefined && typeof m.method === 'string';
const write = (o: unknown): void => { process.stdout.write(JSON.stringify(o) + '\n'); };

interface Part { proc: ChildProcess; build: string | null; exited: boolean; ended: boolean }

/** `recordPath`: the install record the build id is read from; only a test launcher passes another one. */
export async function runRelay(recordPath: string = installRecordPath()): Promise<void> {
  let part: Part | null = null;
  let storedInit: string | null = null;          // the client's initialize line, replayed to a new server part
  let lastList: string | null = null;             // JSON of the last tools/list result passed to the client
  let seq = 0;
  let shuttingDown = false;
  const inflight = new Map<string | number, { method: string; part: Part }>();
  const waiters = new Map<string, { part: Part; done: (m: Msg | null) => void }>();   // relay-own request ids -> answer (null: the part died)
  const pending: string[] = [];
  let busy = false;

  const exitMessage = (code: number | null, signal: NodeJS.Signals | null): string =>
    `kg server part exited (${code !== null ? `code ${code}` : `signal ${signal}`}); the next KG call starts it again`;
  const errorAnswer = (id: string | number, text: string): void => write({ jsonrpc: '2.0', id, error: { code: -32603, message: text } });

  /** `firstStart`: the first part gets the relay's own arguments (`serve:PORT` kills the process on that port once); later ones are plain `serve` and reuse the daemon. */
  /** `build`: the id read before this spawn (R-2); a newer install that lands after the read only causes one more restart. */
  function spawnPart(build: string | null, firstStart = false): Part {
    if (build !== null) lastBuild = build;
    const proc = spawn(process.execPath, [process.argv[1], ...(firstStart ? process.argv.slice(2) : ['serve'])], {
      cwd: process.cwd(),
      env: { ...process.env, [ENV_PROTOCOL]: String(RELAY_PROTOCOL), [ENV_HOST_PID]: String(process.ppid) },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const p: Part = { proc, build, exited: false, ended: false };
    let buf = '';
    proc.stdout!.setEncoding('utf8');   // a multi-byte character split across two chunks must not turn into U+FFFD
    proc.stdout!.on('data', (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line) fromPart(p, line);
      }
    });
    proc.stdin!.on('error', () => { /* the part is gone: the exit handler answers */ });
    proc.on('exit', (code, signal) => {
      p.exited = true;
      for (const [id, f] of [...inflight]) if (f.part === p) { inflight.delete(id); if (!p.ended) errorAnswer(id, exitMessage(code, signal)); }
      for (const [id, w] of [...waiters]) if (w.part === p) { waiters.delete(id); w.done(null); }
      if (part === p) part = null;
      lastExitText = exitMessage(code, signal);
      if (shuttingDown && !part) process.exit(0);
    });
    return p;
  }
  let lastExitText = '';
  let lastBuild: string | null = null;   // the last id read; a failed read must not switch restarts off for a part

  function fromPart(p: Part, line: string): void {
    const m = parse(line);
    if (m && m.id !== undefined && m.method === undefined) {
      const w = waiters.get(String(m.id));
      if (w && w.part === p) { waiters.delete(String(m.id)); w.done(m); return; }
      const f = inflight.get(m.id);
      if (f) {
        inflight.delete(m.id);
        if (f.method === 'tools/list' && m.result !== undefined) lastList = JSON.stringify(m.result);
      }
    }
    if (p !== part && p.ended) return;   // an ended server part says nothing more
    process.stdout.write(line + '\n');
  }

  function toPart(p: Part, line: string): void { if (!p.exited) p.proc.stdin!.write(line + '\n'); }
  function ask(p: Part, method: string, params?: unknown): Promise<Msg | null> {
    const id = `kg-relay-${++seq}`;
    return new Promise((resolve) => { waiters.set(id, { part: p, done: resolve }); toPart(p, JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })); });
  }
  function endPart(p: Part): void { p.ended = true; try { p.proc.stdin!.end(); } catch { /* gone */ } }

  /** Start a server part and replay the handshake; true when it is ready. A tools/list difference tells the client. */
  async function startWithReplay(build: string | null): Promise<boolean> {
    const p = spawnPart(lastBuild === null ? null : build ?? lastBuild);   // no id at relay start: never restart (E-1)
    part = p;
    if (storedInit === null) return true;
    const init = parse(storedInit);
    const a = await ask(p, 'initialize', init?.params);
    if (!a) return false;
    toPart(p, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    const list = await ask(p, 'tools/list');
    if (!list) return false;
    const text = JSON.stringify(list.result);
    if (lastList !== null && text !== lastList) { write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }); lastList = text; }
    return true;
  }

  function failQueue(first: Msg & { id: string | number }): void {
    const text = lastExitText || 'kg server part exited; the next KG call starts it again';
    errorAnswer(first.id, text);
    for (const l of pending.splice(0)) { const m = parse(l); if (isRequest(m)) errorAnswer(m.id, text); }
  }

  async function handle(line: string): Promise<void> {
    const m = parse(line);
    if (!m) { if (part) toPart(part, line); return; }
    if (isRequest(m)) {
      if (m.method === 'initialize') {
        if (!part) { part = spawnPart(lastBuild === null ? null : buildId(recordPath)); }   // no id at relay start: never restart (E-1)
        storedInit = line;
        toPart(part, line);
        inflight.set(m.id, { method: m.method, part });
        return;
      }
      const cur = buildId(recordPath);
      let restart = false;
      if (!part) restart = true;
      else if (cur !== null && part.build !== null && cur !== part.build && inflight.size === 0) restart = true;
      if (restart) {
        if (part) { endPart(part); part = null; }
        const ok = await startWithReplay(cur);
        if (!ok) { failQueue(m); return; }
      }
      inflight.set(m.id, { method: m.method, part: part! });
      toPart(part!, line);
      return;
    }
    // notification or a response of the client
    if (part) toPart(part, line);
    // A cancelled request is over for the relay: the server part may never answer it, and it must not block restarts for good.
    if (m.method === 'notifications/cancelled' && m.params && (typeof m.params.requestId === 'string' || typeof m.params.requestId === 'number')) inflight.delete(m.params.requestId);
  }

  async function drain(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      while (pending.length) await handle(pending.shift()!);
    } finally { busy = false; }
  }

  function shutdown(): void {
    if (shuttingDown) return;
    shuttingDown = true;
    if (!part) process.exit(0);
    endPart(part);
  }

  part = spawnPart(buildId(recordPath), true);
  let inBuf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d: string) => {
    inBuf += d;
    let i: number;
    while ((i = inBuf.indexOf('\n')) >= 0) {
      const line = inBuf.slice(0, i);
      inBuf = inBuf.slice(i + 1);
      if (line) pending.push(line);
    }
    void drain();
  });
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, shutdown);
}
