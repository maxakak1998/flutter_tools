#!/usr/bin/env npx tsx
/**
 * The Epic key and the one lookup of a bead's Epic review (Epic knowle-n1z37og): the title-line split, the key, and
 * `currentEpicRecord` (text hash or Epic key, newest record wins). Pure functions on a temp review folder; no process starts.
 * Usage: npx tsx scripts/epic-key-test.ts
 */
import { createHash } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { currentEpicRecord, epicKey, epicKeyOfText, splitEpicTitle, textHash, writeRecord, type ReviewRecord, type ReviewStatus } from '../src/pr/agent-review.js';
import { epicText } from '../src/pr/render.js';
import { loadTemplateSet, shippedTemplatesDir, type RolesFile, type TemplateSet } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const roles: RolesFile = set.roles[set.set.bead];
const kg = mkdtempSync(join(tmpdir(), 'kg-epic-key-'));
let n = 0;
/** A review record of `text` as the reviewer writes it (`withKey`) or as an older kg wrote it (no epic_key). */
function put(text: string, o: { status?: ReviewStatus; at?: string | null; withKey?: boolean; roles?: RolesFile } = {}): ReviewRecord {
  const at = o.at === undefined ? new Date(Date.UTC(2026, 11, 1, 0, 0, ++n)).toISOString() : o.at;
  const key = o.withKey === false ? undefined : epicKeyOfText(text, o.roles ?? roles);
  const r = { schema: 'kg-review/1', kind: 'epic', sha256: textHash(text), ...(key ? { epic_key: key } : {}), status: o.status ?? 'pass', model_status: '', findings: [], text: '', error: null,
    source: `t${n}`, runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: '', ...(at === null ? {} : { finished_at: at }) } as unknown as ReviewRecord;
  writeRecord(kg, r);
  return r;
}
const find = (title: string, description: string) => currentEpicRecord(kg, roles, title, description);

const T = 'Fix the login timeout';
const BODY = '# In short\nLogin times out.\n\n# Problem\nIt is slow.\n\n# Goal\nIt is fast.';

try {
  console.error('\n📋 The split and the key (R-1)');
  assert(splitEpicTitle(`# ${T}\n\n${BODY}`, roles).title === T && splitEpicTitle(`EPIC: ${T}\n\n${BODY}`, roles).title === T, '"# T" and "EPIC: T" give the title T');
  assert(epicKeyOfText(`# ${T}\n\n${BODY}`, roles) === epicKeyOfText(`EPIC: ${T}\n\n${BODY}`, roles) && epicKeyOfText(`# ${T}\n\n${BODY}`, roles) === sha(`${T}\n\n${BODY}`), 'both styles give sha256 of title, blank line, body');
  const inShort = splitEpicTitle(`# In short\nText.\n\n# Problem\nP.`, roles);
  assert(inShort.title === '' && inShort.body.startsWith('# In short'), 'E-1: "# In short" first is a section heading: empty title, the whole text is the body');
  for (const bad of [`## ${T}\n\nb`, `#${T}\n\nb`, `Epic: ${T}\n\nb`, `EPIC:\n\nb`, `# \n\nb`]) assert(splitEpicTitle(bad, roles).title === '', `E-2: ${JSON.stringify(bad.split('\n')[0])} is not a title line`);
  assert(epicKeyOfText(`# ${T}\r\n\r\n${BODY.replace(/\n/g, '\r\n')}\r\n\r\n\r\n`, roles) === epicKeyOfText(`# ${T}\n\n${BODY}`, roles), 'E-3: CRLF and trailing blank lines do not change the key');
  assert(epicKeyOfText('', roles) === undefined && epicKeyOfText('\n \n', roles) === undefined && epicKey('', '') === undefined, 'an empty text has no key');
  assert(find('', '') === null && find('X', '') === null, 'an empty Epic matches no record');

  console.error('\n📋 The lookup: the journey (R-2, R-3)');
  const file = put(`# ${T}\n\n${BODY}`);
  assert(find(T, BODY)?.sha256 === file.sha256, 'R-2: a "# T" file stored as title T plus the rest is found by its key');
  const epicFile = put(`EPIC: ${T}\n\n${BODY}`, { at: '2026-12-02T00:00:00.000Z' });
  assert(find(T, BODY)?.sha256 === epicFile.sha256, 'an "EPIC: T" file with the same body is found too (the newer one counts)');
  assert(find(T, `${BODY}\nAn added line.`) === null, 'R-3: one changed body line asks for a new review');
  assert(find('Fix login timeouts', BODY) === null && find('Fix the login timeout', BODY.replace('It is slow.', 'It hangs.')) === null, 'E-4: a different title or body line is not reviewed');
  assert(find('Y', `# ${T}\n\n${BODY}`) !== null, 'a description that is the whole reviewed file counts whatever the bead title (text hash)');
  assert(find('Y', `# X\n\n${BODY}`) === null, 'E-14: bead title Y, description starting "# X": not reviewed through the key of Y');
  put(`# Y\n\n# X\n\n${BODY}`);
  assert(find('Y', `# X\n\n${BODY}`) !== null, 'the key of a bead whose description holds a title line works with the file of the same title');
  // the zi4muuv-style case: the description starts with its own title line
  put(`# Fix more\n\n${BODY}`);
  assert(find('Other title', `EPIC: Fix more\n\n${BODY}`) !== null, 'a description that starts with a title line is also keyed by that line and the rest');

  console.error('\n📋 Which record counts (R-4)');
  const T2 = 'Count the newest record';
  put(`# ${T2}\n\n${BODY}`, { status: 'pass', at: '2026-12-03T00:00:00.000Z' });
  put(`EPIC: ${T2}\n\n${BODY}`, { status: 'fail', at: '2026-12-04T00:00:00.000Z' });
  assert(find(T2, BODY)?.status === 'fail', 'E-5: an older pass and a newer fail with the same key: fail counts');
  const T3 = 'Time decides';
  put(`# ${T3}\n\n${BODY}`, { status: 'fail', at: null });
  put(`EPIC: ${T3}\n\n${BODY}`, { status: 'pass', at: '2026-12-05T00:00:00.000Z' });
  assert(find(T3, BODY)?.status === 'pass', 'E-8: a record without finished_at next to one with it: the one with the time counts');
  const T4 = 'Same time';
  put(`# ${T4}\n\n${BODY}`, { status: 'pass', at: '2026-12-06T00:00:00.000Z' });
  put(`EPIC: ${T4}\n\n${BODY}`, { status: 'fail', at: '2026-12-06T00:00:00.000Z' });
  assert(find(T4, BODY)?.status === 'fail', 'E-8: the same time, pass and fail: fail counts');
  const T5 = 'Error runs';
  put(`# ${T5}\n\n${BODY}`, { status: 'pass', at: '2026-12-07T00:00:00.000Z' });
  put(`EPIC: ${T5}\n\n${BODY}`, { status: 'error', at: '2026-12-08T00:00:00.000Z' });
  assert(find(T5, BODY)?.status === 'pass', 'E-8: a newer error run never hides the older pass');
  put(`# Only error\n\n${BODY}`, { status: 'error' });
  assert(find('Only error', BODY) === null, 'an error record alone is no review');

  console.error('\n📋 Older records and a changed roles file (R-4, E-12)');
  const T6 = 'A record from before the key';
  put(epicText(roles, T6, BODY), { withKey: false });
  assert(find(T6, BODY)?.status === 'pass', 'E-15 (a): a record without epic_key counts through "EPIC: <title>" plus the description');
  put(BODY, { withKey: false });
  assert(find('Any title here', BODY)?.status === 'pass', 'E-15 (b): a record without epic_key counts through the description alone');
  const T7 = 'Fix the login timeout again';
  const B7 = `${BODY}\n\n# Terms\nNone.`; // its own body: the description-only record above must not match it
  put(`# ${T7}\n\n${B7}`);
  const changed: RolesFile = { ...roles, sections: [...(roles.sections ?? []), { role: 'section', heading: `# ${T7}`, required: false }] };
  assert(find(T7, B7) !== null && currentEpicRecord(kg, changed, T7, B7) === null, 'E-12: a roles file that declares the title line as a section heading loses the key match (a new review is asked for)');
  assert(currentEpicRecord(kg, changed, 'Y', `# ${T}\n\n${BODY}`) !== null, 'BR-2 wins: the description that is the whole reviewed file still counts after a roles-file change (text hash)');
} finally { rmSync(kg, { recursive: true, force: true }); }

console.error(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
