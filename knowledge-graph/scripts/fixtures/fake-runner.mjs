#!/usr/bin/env node
// A stand-in for an agent program, for tests only: it never calls a model. It reads the prompt on stdin and
// prints a canned answer. Environment:
//   FAKE_RUNNER_ANSWERS  JSON file holding an array of answers; start n prints answer n (the last one repeats)
//   FAKE_RUNNER_LOG      appends {argv, prompt_bytes, cwd, files} per start (files = the names in its working folder), and {done} when it answered
//   FAKE_RUNNER_COPY_DIR  copies every file of its working folder into this folder (made if missing) before answering
//   FAKE_RUNNER_PACKET_OUT  copies the .knowledge-graph/packet folder of its working folder (the proof files, recursively) into this folder
//   FAKE_RUNNER_PROMPT_OUT  writes the prompt it received
//   FAKE_RUNNER_ENV_OUT  writes its environment as JSON
//   FAKE_RUNNER_NOISE    a line printed before the answer (a launcher's notice, spec 14.8)
//   FAKE_RUNNER_STDERR   text written to the error channel before the answer
//   FAKE_RUNNER_SLEEP_MS wait before answering; FAKE_RUNNER_EXIT the exit code
//   FAKE_RUNNER_GATE     hold (after logging its start, with its pid) until this file exists, then answer
//   FAKE_RUNNER_HOLD_FOR  hold (after logging its start) until the log holds this many starts, or for 60 s
//   FAKE_RUNNER_SIGNAL_PARENT  a signal name sent to the program that started it, right after the answer is printed (before it exits)
//   FAKE_RUNNER_IGNORE_TERM  ignore SIGTERM and hold until SIGKILL; log {tick, folder_exists} for its working folder every 100 ms
// A question of the effect list (the first run of the code check, known by its first line) is answered apart from all of the above: it uses no
// entry of FAKE_RUNNER_ANSWERS and none of the knobs above, and it is logged to <FAKE_RUNNER_LOG>.effects as {n, argv, cwd, files, prompt}.
//   FAKE_RUNNER_EFFECTS  JSON file holding an array of answers; start n prints answer n (the last one repeats). Without it: `R-n | none` for
//                        each requirement id of the question
//   FAKE_RUNNER_EFFECTS_SLEEP_MS, _STDERR, _EXIT, _SIGNAL_PARENT  as the knobs above, for these starts only
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';

if (process.env.FAKE_RUNNER_IGNORE_TERM) process.on('SIGTERM', () => {});

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const prompt = Buffer.concat(chunks).toString('utf-8');
const log = process.env.FAKE_RUNNER_LOG;
if (prompt.startsWith('Below are the goal (')) {
  const effectsLog = log && `${log}.effects`;
  const n = effectsLog && existsSync(effectsLog) ? readFileSync(effectsLog, 'utf-8').split('\n').filter(Boolean).length : 0;
  if (effectsLog) appendFileSync(effectsLog, `${JSON.stringify({ n, argv: process.argv.slice(2), cwd: process.cwd(), files: readdirSync(process.cwd()).sort(), prompt })}\n`);
  const file = process.env.FAKE_RUNNER_EFFECTS;
  const answers = file ? JSON.parse(readFileSync(file, 'utf-8'))
    : [[...new Set([...prompt.matchAll(/\[(R-\d+)\]/g)].map(m => m[1]))].map(id => `${id} | none`).join('\n')];
  await new Promise(r => setTimeout(r, Number(process.env.FAKE_RUNNER_EFFECTS_SLEEP_MS ?? 0)));
  if (process.env.FAKE_RUNNER_EFFECTS_STDERR) process.stderr.write(`${process.env.FAKE_RUNNER_EFFECTS_STDERR}\n`);
  await new Promise(r => process.stdout.write(answers[Math.min(n, answers.length - 1)], r));
  if (process.env.FAKE_RUNNER_EFFECTS_SIGNAL_PARENT) process.kill(process.ppid, process.env.FAKE_RUNNER_EFFECTS_SIGNAL_PARENT);
  process.exit(Number(process.env.FAKE_RUNNER_EFFECTS_EXIT ?? 0));
}
const starts = log && existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0;
if (log) appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), prompt_bytes: Buffer.byteLength(prompt), cwd: process.cwd(), pid: process.pid, files: readdirSync(process.cwd()).sort() })}\n`);
if (process.env.FAKE_RUNNER_COPY_DIR) {
  mkdirSync(process.env.FAKE_RUNNER_COPY_DIR, { recursive: true });
  for (const f of readdirSync(process.cwd())) copyFileSync(f, `${process.env.FAKE_RUNNER_COPY_DIR}/${f}`);
}
if (process.env.FAKE_RUNNER_PACKET_OUT && existsSync('.knowledge-graph/packet')) cpSync('.knowledge-graph/packet', process.env.FAKE_RUNNER_PACKET_OUT, { recursive: true });
if (process.env.FAKE_RUNNER_PROMPT_OUT) writeFileSync(process.env.FAKE_RUNNER_PROMPT_OUT, prompt);
if (process.env.FAKE_RUNNER_ENV_OUT) writeFileSync(process.env.FAKE_RUNNER_ENV_OUT, JSON.stringify(process.env));
if (process.env.FAKE_RUNNER_IGNORE_TERM) {
  const here = process.cwd();
  let tick = 0;
  setInterval(() => { if (log) appendFileSync(log, `${JSON.stringify({ tick: ++tick, folder_exists: existsSync(here) })}\n`); }, 100);
  await new Promise(() => {}); // until SIGKILL
}
const gate = process.env.FAKE_RUNNER_GATE;
while (gate && !existsSync(gate)) await new Promise(r => setTimeout(r, 50));
const holdFor = Number(process.env.FAKE_RUNNER_HOLD_FOR ?? 0);
if (holdFor) {
  const started = () => readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length;
  const end = Date.now() + 60_000;
  while (started() < holdFor && Date.now() < end) await new Promise(r => setTimeout(r, 50));
}
const sleep = Number(process.env.FAKE_RUNNER_SLEEP_MS ?? 0);
if (sleep) await new Promise(r => setTimeout(r, sleep));
const answers = process.env.FAKE_RUNNER_ANSWERS ? JSON.parse(readFileSync(process.env.FAKE_RUNNER_ANSWERS, 'utf-8')) : ['ok'];
if (process.env.FAKE_RUNNER_NOISE) process.stdout.write(`${process.env.FAKE_RUNNER_NOISE}\n`);
if (process.env.FAKE_RUNNER_STDERR) process.stderr.write(`${process.env.FAKE_RUNNER_STDERR}\n`);
process.stdout.write(answers[Math.min(starts, answers.length - 1)]);
if (process.env.FAKE_RUNNER_SIGNAL_PARENT) process.kill(process.ppid, process.env.FAKE_RUNNER_SIGNAL_PARENT);
if (log) appendFileSync(log, `${JSON.stringify({ done: starts })}\n`);
process.exitCode = Number(process.env.FAKE_RUNNER_EXIT ?? 0);
