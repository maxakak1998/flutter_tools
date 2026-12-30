/**
 * A fake Ollama for tests that start a temp daemon (workflow-tools W1 plan). It answers
 * /api/tags and /api/embed with one deterministic 1024-dim vector per input text: different
 * texts give near-orthogonal vectors (no dedup, no auto-link), the same text gives the same
 * vector. Tests set `config.ollama.url` to its url so the daemon never calls the real Ollama.
 */

import { createServer } from 'http';
import { createHash } from 'crypto';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

export function fakeVector(text: string): number[] {
  const bytes = createHash('sha256').update(text).digest();
  const v = new Array<number>(EMBEDDING_DIMENSIONS);
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    v[i] = (bytes[(i >> 3) % bytes.length] >> (i & 7)) & 1 ? 1 : -1;
  }
  return v;
}

export interface FakeOllamaControl {
  /** /api/embed never answers (an old server after a brew upgrade: /api/tags still says 200). */
  hangEmbed?: boolean;
  /** /api/embed answers 500. */
  failEmbed?: boolean;
  /** /api/embed answers 500 when the request holds this text: one store fails, the calls before it do not. */
  failOn?: string;
  /**
   * /api/embed answers after this many ms. A test widens the window in which the daemon waits for its embedder (the startup
   * import embeds the sync folder under the RPC mutex); the answer comes from THIS process, so it also shows a test that blocks
   * its own event loop (spawnSync) while the daemon waits.
   */
  delayEmbedMs?: number;
  /** A test's own vector for a text (e.g. a known cosine similarity); undefined falls back to fakeVector. */
  vectorFor?: (text: string) => number[] | undefined;
  /** Counts the /api/embed requests this server has answered (a test reads it to prove ORDER instead of a clock). */
  embedsAnswered?: number;
}

/** `control` is read per request, so a test can flip a mode while the server runs. */
export async function startFakeOllama(control: FakeOllamaControl = {}): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (!(req.url ?? '').startsWith('/api/tags')) {
        if (control.hangEmbed) return;   // never answer
        if (control.failEmbed || (control.failOn && body.includes(control.failOn))) { res.writeHead(500); res.end('down'); return; }
      }
      const isTags = (req.url ?? '').startsWith('/api/tags');
      const answer = (): void => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (isTags) { res.end(JSON.stringify({ models: [{ name: 'bge-m3:latest' }] })); return; }
        let input: unknown = '';
        try { input = JSON.parse(body).input; } catch { /* empty body */ }
        const texts = Array.isArray(input) ? input.map(String) : [String(input ?? '')];
        control.embedsAnswered = (control.embedsAnswered ?? 0) + 1;
        res.end(JSON.stringify({ embeddings: texts.map(t => control.vectorFor?.(t) ?? fakeVector(t)) }));
      };
      if (!isTags && control.delayEmbedMs) setTimeout(answer, control.delayEmbedMs); else answer();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); }),
  };
}
