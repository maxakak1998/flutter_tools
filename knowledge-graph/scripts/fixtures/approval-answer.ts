#!/usr/bin/env npx tsx
/** One process answering an approval record: `approval-answer.ts <kgDir> <id> <approved|rejected> <via>`; prints `ok` or the refusal line. */
import { answerApproval } from '../../src/approvals/store.js';

const [kgDir, id, status, via] = process.argv.slice(2);
const r = answerApproval(kgDir, id, { status: status as 'approved' | 'rejected', via, reason: status === 'rejected' ? 'race' : '' });
process.stdout.write(r.ok ? 'ok\n' : `${r.line}\n`);
