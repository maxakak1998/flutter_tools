#!/usr/bin/env npx tsx
/**
 * The CI workflow and its skip list (packet kg-ci, EV-2): plain text checks of ../.github/workflows/kg-ci.yml and
 * scripts/ci-skip.txt, with no YAML dependency. A workflow cannot be run here, so this pins the contract a
 * pull request run depends on: the trigger paths, the runner, the timeout, the steps, the summary and failure
 * steps, no secret and no packet path, and a skip list whose every line names an existing file with a reason.
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const pkg = join(import.meta.dirname, '..');
const wfPath = join(pkg, '..', '.github', 'workflows', 'kg-ci.yml');
assert(existsSync(wfPath), 'the workflow file exists at the repository root');
const wf = existsSync(wfPath) ? readFileSync(wfPath, 'utf-8') : '';
const code = wf.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');   // comments may name what the workflow avoids

// trigger: pull_request with exactly two path filters
const on = /^on:\s*\n([\s\S]*?)(?=^\S)/m.exec(code)?.[1] ?? '';
assert(/^ {2}pull_request:\s*$/m.test(on) && !/^ {2}(push|pull_request_target|workflow_dispatch|schedule):/m.test(on), 'triggers only on pull_request', on);
const pathsBlock = /^ {4}paths:\s*\n((?: {6}- .*\n?)+)/m.exec(on)?.[1] ?? '';
const paths = pathsBlock.split('\n').filter(Boolean).map(l => l.replace(/^\s*-\s*/, '').replace(/^['"]|['"]$/g, ''));
assert(JSON.stringify(paths) === JSON.stringify(['knowledge-graph/**', '.github/workflows/kg-ci.yml']), 'exactly the two path filters', JSON.stringify(paths));

// job
assert(/^name:\s*kg-ci\s*$/m.test(code) && /^ {2}suite:\s*$/m.test(code), 'workflow kg-ci with one job suite (check name kg-ci / suite)');
assert((code.match(/^ {2}[a-z][\w-]*:\s*$/gm) ?? []).filter(l => !/^ {2}(pull_request|suite):/.test(l)).length === 0, 'no other job or trigger key at two-space level');
assert(/runs-on:\s*ubuntu-latest\b/.test(code), 'runs on ubuntu-latest');
assert(/timeout-minutes:\s*60\b/.test(code), 'timeout-minutes: 60');
assert(/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(code), 'permissions: contents: read');
assert(/working-directory:\s*knowledge-graph\b/.test(code), 'steps run in knowledge-graph');
assert(/uses:\s*actions\/checkout@/.test(code), 'actions/checkout');
assert(/uses:\s*actions\/setup-node@/.test(code) && /node-version:\s*['"]?22\b/.test(code), 'actions/setup-node with Node 22');
assert(/cache:\s*npm/.test(code) && /cache-dependency-path:\s*knowledge-graph\/package-lock\.json/.test(code), 'npm cache keyed on knowledge-graph/package-lock.json');
const ci = code.indexOf('npm ci'), build = code.indexOf('npm run build'), runner = code.indexOf('run-suite-parallel.sh');
assert(ci > 0 && build > ci && runner > build, 'npm ci, then npm run build, then the runner, in that order');
assert(/uses:\s*actions\/checkout@[^\n]*\n\s+with:\s*\n\s+fetch-depth:\s*0\b/.test(code), 'knowle-8py7a86 R-11: the checkout takes the full history (fetch-depth: 0)');
const checkStep = code.slice(code.indexOf('- name: Module coverage'), code.indexOf('- name: Run the suite'));
assert(/run:\s*node dist\/cli\.js change modules --check --base origin\/\$\{\{ github\.base_ref \}\}\s*$/.test(checkStep.trim()) && code.indexOf('- name: Build') < code.indexOf('- name: Module coverage'), 'knowle-8py7a86 R-11: check mode runs after the build, against origin/<base_ref>', checkStep);
assert(/KG_SUITE_SKIP_BUILD:\s*['"]?1['"]?/.test(code), 'the runner step sets KG_SUITE_SKIP_BUILD=1');
assert(/KG_SUITE_SKIP:\s*scripts\/ci-skip\.txt/.test(code), 'the runner step sets KG_SUITE_SKIP=scripts/ci-skip.txt');
const runnerStep = code.split(/^ {6}- /m).find(s => s.includes('run-suite-parallel.sh')) ?? '';
assert(/shell:\s*bash\b/.test(runnerStep) && /RUNNER_TEMP/.test(runnerStep), 'the runner step uses shell: bash and saves its output under RUNNER_TEMP', runnerStep);
const stepOf = (cond: string) => code.split(/^ {6}- /m).find(s => new RegExp(`^\\s*if:\\s*${cond}\\s*$`, 'm').test(s)) ?? '';
const summary = stepOf('always\\(\\)');
assert(/GITHUB_STEP_SUMMARY/.test(summary) && /FLAKY\|REAL|REAL\|FLAKY/.test(summary) && /No flaky or real failures\./.test(summary), 'if: always() step writes the FLAKY and REAL lines or the none line to the job summary', summary);
const failure = stepOf('failure\\(\\)');
assert(/tail -n 80/.test(failure) && /rerun\.log/.test(failure) && /REAL/.test(failure), 'if: failure() step prints tail -n 80 of each REAL file re-run log', failure);
assert(/did not run/.test(summary) && /did not run/.test(failure), 'both steps say so when the runner did not run');

// R-11 (Epic knowle-p4knd8w, dogfood item 41): a FLAKY file's failed first attempt is not lost, and the whole logs folder is kept
const stepNamed = (name: string) => code.split(/^ {6}- /m).find(s => new RegExp(`^name:\\s*${name}\\s*$`, 'm').test(s)) ?? '';
const flaky = stepNamed('Flaky first attempts');
assert(/^\s*if:\s*always\(\)\s*$/m.test(flaky) && /grep -E '\^FLAKY '/.test(flaky), 'R-11: an if: always() step reads the FLAKY lines of the runner output', flaky);
assert(/tail -n 80/.test(flaky) && /\.log"/.test(flaky) && !/rerun\.log/.test(flaky), 'R-11: it prints tail -n 80 of the first attempt log (NAME.log), not the passing re-run', flaky);
assert(/did not run/.test(flaky), 'R-11: it says so when the runner did not run');
const collect = stepNamed('Collect suite logs');
assert(/^\s*if:\s*always\(\)\s*$/m.test(collect) && /sed -n 's\/\^logs: \/\/p'/.test(collect) && /kg-suite-logs/.test(collect) && /RUNNER_TEMP/.test(collect), 'R-11: an if: always() step copies the runner logs folder (the `logs:` line) to RUNNER_TEMP/kg-suite-logs', collect);
const upload = stepNamed('Upload suite logs');
assert(/uses:\s*actions\/upload-artifact@/.test(upload) && /^\s*if:\s*always\(\)\s*$/m.test(upload) && /name:\s*kg-suite-logs\b/.test(upload) && /path:\s*\$\{\{ runner\.temp \}\}\/kg-suite-logs/.test(upload) && /if-no-files-found:\s*ignore/.test(upload), 'R-11: actions/upload-artifact uploads kg-suite-logs from runner.temp, always, and never fails for an empty folder', upload);
const order = ['Job summary', 'Flaky first attempts', 'Collect suite logs', 'Upload suite logs'].map(n => code.indexOf(`name: ${n}`));
assert(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), 'R-11: the four steps run in that order, after the runner step', order.join(','));

// no secret, no packet
assert(!/secrets\./.test(code), 'no secrets. reference');
assert(!/\.knowledge-graph\/(state|packets)/.test(code) && !/OUTPUT\.md|TODO\.md|EVIDENCE\.md|packet\.json/.test(code), 'no packet or state path');

// skip list
const skipPath = join(pkg, 'scripts', 'ci-skip.txt');
assert(existsSync(skipPath), 'scripts/ci-skip.txt exists');
const entries = (existsSync(skipPath) ? readFileSync(skipPath, 'utf-8') : '').split('\n').filter(l => l.trim() && !l.startsWith('#'));
assert(entries.length > 0, 'the skip list names at least one file');
for (const l of entries) {
  const m = /^(scripts\/[\w.-]+-test\.ts) (\S.*)$/.exec(l);
  assert(!!m && existsSync(join(pkg, m[1])), `skip line names an existing test file with a reason: ${l.slice(0, 60)}`, l);
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
