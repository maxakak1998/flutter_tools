#!/usr/bin/env npx tsx
/**
 * Item ids and closing brackets (Epic knowle-hx04pu1, E-3 and E-4): the id fault names the form to use and the next free id
 * (roles-parse.ts parseItemLine); C2 names the words of a closing bracket group that are not ids (lint.ts). Temp folders only.
 */
import { parseFile } from '../src/pr/roles-parse.js';
import { checkEpic } from '../src/pr/lint.js';
import { shippedTemplatesDir, loadTemplateSet, type TemplateSet } from '../src/pr/templates.js';
import { epicDescription } from './fixtures/pr-fixture.js';
import { makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { assert, lint, edit, finish } from './fixtures/pr-lint-helpers.js';

const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const outName = set.set.files.find(f => set.roles[f].sections?.some(s => s.role === 'requirements'))!;
const todoName = set.set.files.find(f => set.roles[f].sections?.some(s => s.role === 'phases'))!;
const heading = (name: string, role: string) => set.roles[name].sections!.find(s => s.role === role)!.heading;
const brHeading = heading(set.set.bead, 'business_rules');
const reasons = (name: string, text: string): string[] => parseFile(name, text, set.roles[name]).badItems.map(b => b.reason);
const okIds = (name: string, text: string): string[] => parseFile(name, text, set.roles[name]).items.map(i => i.id);

// E-3: the whole-number reason with the next free id
{
  const br = (lines: string) => `${brHeading}\n${lines}\n`;
  let r = reasons(set.set.bead, br('- [BR-1] a\n- [BR-3] b\n- [BR-8] c\n- [BR-8a] d'));
  assert(r.length === 1 && r[0].includes('use a whole number, such as BR-9'), 'E-3: BR-8a with BR-1, BR-3, BR-8 used: "use a whole number, such as BR-9"', r.join(' | '));
  r = reasons(set.set.bead, br('- [BR-1a] d'));
  assert(r.length === 1 && r[0].includes('such as BR-1') && !r[0].includes('BR-1a,'), 'E-3: BR-1a in an empty list: "such as BR-1"', r.join(' | '));
  r = reasons(set.set.bead, br('- [BR-1] a\n- [BR-8.1] d'));
  assert(r.length === 1 && r[0].includes('use a whole number, such as BR-2'), 'E-3: BR-8.1 gets the whole-number reason', r.join(' | '));
  const outH = heading(outName, 'requirements');
  r = reasons(outName, `${outH}\n- [ ] [R-1] a\n- [ ] [R-2-b] d`);
  assert(r.length === 1 && r[0].includes('use a whole number, such as R-2'), 'E-3: R-2-b gets the whole-number reason', r.join(' | '));
  assert(okIds(outName, `${outH}\n- [ ] [R-2] a`).join() === 'R-2' && reasons(outName, `${outH}\n- [ ] [R-2] a`).length === 0, 'E-3: R-2 parses as today');
  const ph = (n: number, lines: string) => `## Phase ${n}: P\nGoal: g\n${lines}\n`;
  r = reasons(todoName, ph(1, '- [ ] [T-1.1] a\n- [ ] [T-1.2] b\n- [ ] [T-1.3] c\n- [ ] [T-1.4] d\n- [ ] [T-1.4a] e'));
  assert(r.length === 1 && r[0].includes('use phase and number, such as T-1.5'), 'E-3: T-1.4a in phase 1 holding T-1.1 to T-1.4: "use phase and number, such as T-1.5"', r.join(' | '));
  r = reasons(todoName, ph(1, '- [ ] [T-1.1] a') + ph(2, '- [ ] [T-2.1] b\n- [ ] [T-x.1] c'));
  assert(r.length === 1 && r[0].includes('such as T-2.2'), 'E-3: T-x.1 under phase 2 holding T-2.1: "such as T-2.2"', r.join(' | '));
  assert(okIds(todoName, ph(1, '- [ ] [T-1.4] d')).join() === 'T-1.4', 'E-3: T-1.4 parses as today');
  assert(checkEpic(set, epicDescription(set).replace(/- \[BR-1\]/, '- [BR-1a]'), 'draft').some(x => x.reason.includes('use a whole number')), 'E-3: the Epic check shows the same reason');
}

// E-4: C2 names what the closing brackets hold
{
  const g = await makeGoodPacketCopy();
  try {
    const c2 = async (from: string, to: string): Promise<string[]> => {
      edit(g, 'OUTPUT.md', s => s.replace(from, to));
      const r = await lint(g, false);
      return r.violations.filter(v => v.rule === 'C2' && v.item === 'R-3').map(v => v.reason);
    };
    const line = (await import('fs')).readFileSync(`${g.dir}/OUTPUT.md`, 'utf-8').split('\n').find(l => l.includes('[R-3]'))!;
    const bare = line.replace(/\s*\([^)]*\)\s*$/, '');
    assert(line !== bare, 'E-4 setup: the R-3 line ends in a bracket group', line);
    let r = await c2(line, `${bare} (Goal, AC-9)`);
    assert(r.length === 1 && r[0].includes('(Goal, AC-9)') && r[0].includes('hold Goal') && r[0].includes('keep only ids') && r[0].includes('such as (AC-9)'), 'E-4: (Goal, AC-9) names Goal and suggests (AC-9)', r.join(' | '));
    r = await c2(`${bare} (Goal, AC-9)`, `${bare} (Goal, Users)`);
    assert(r.length === 1 && r[0].includes('name no id') && r[0].includes('such as (AC-1)'), 'E-4: (Goal, Users) names no id', r.join(' | '));
    r = await c2(`${bare} (Goal, Users)`, `${bare} (AC-9a)`);
    assert(r.length === 1 && r[0].includes('AC-9a') && r[0].includes('not ids'), 'E-4: (AC-9a) is named as not an id', r.join(' | '));
    r = await c2(`${bare} (AC-9a)`, bare);
    assert(r.length === 1 && r[0] === 'serves nothing', 'E-4: no bracket group keeps "serves nothing"', r.join(' | '));
    r = await c2(bare, `${bare} (for example a slow network)`);
    assert(r.length === 1 && r[0].includes('name no id'), 'E-4: a requirement ending in a plain bracket remark names no id', r.join(' | '));
  } finally { g.cleanup(); }
}

finish();
