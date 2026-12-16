#!/usr/bin/env node
// A stand-in for an agent program, for tests only: it never calls a model. It reads the prompt on stdin and
// prints a canned answer. Environment:
//   FAKE_RUNNER_ANSWERS  JSON file holding an array of answers; start n prints answer n (the last one repeats)
//   FAKE_RUNNER_LOG      appends {argv, prompt_bytes, cwd, files} per start (files = the names in its working folder), and {done} when it answered
//   FAKE_RUNNER_PROMPT_OUT  writes the prompt it received
//   FAKE_RUNNER_ENV_OUT  writes its environment as JSON
//   FAKE_RUNNER_NOISE    a line printed before the answer (a launcher's notice, spec 14.8)
//   FAKE_RUNNER_STDERR   text written to the error channel before the answer
//   FAKE_RUNNER_SLEEP_MS wait before answering; FAKE_RUNNER_EXIT the exit code
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const prompt = Buffer.concat(chunks).toString('utf-8');
const log = process.env.FAKE_RUNNER_LOG;
const starts = log && existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0;
if (log) appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), prompt_bytes: Buffer.byteLength(prompt), cwd: process.cwd(), files: readdirSync(process.cwd()).sort() })}\n`);
if (process.env.FAKE_RUNNER_PROMPT_OUT) writeFileSync(process.env.FAKE_RUNNER_PROMPT_OUT, prompt);
if (process.env.FAKE_RUNNER_ENV_OUT) writeFileSync(process.env.FAKE_RUNNER_ENV_OUT, JSON.stringify(process.env));
const sleep = Number(process.env.FAKE_RUNNER_SLEEP_MS ?? 0);
if (sleep) await new Promise(r => setTimeout(r, sleep));
const answers = process.env.FAKE_RUNNER_ANSWERS ? JSON.parse(readFileSync(process.env.FAKE_RUNNER_ANSWERS, 'utf-8')) : ['ok'];
if (process.env.FAKE_RUNNER_NOISE) process.stdout.write(`${process.env.FAKE_RUNNER_NOISE}\n`);
if (process.env.FAKE_RUNNER_STDERR) process.stderr.write(`${process.env.FAKE_RUNNER_STDERR}\n`);
process.stdout.write(answers[Math.min(starts, answers.length - 1)]);
if (log) appendFileSync(log, `${JSON.stringify({ done: starts })}\n`);
process.exitCode = Number(process.env.FAKE_RUNNER_EXIT ?? 0);
