# U4b Short pre-filled set and the Problems section: independent review (opus, read-only), 2026-12-11

Verdict: NO-GO. Clean: an old project set (no short_dir, no Problems) loads with no T/K1 and the gate stays on;
templates init copies short/; PR5 passes; the Problems section (none-text, PB bullets, serves []) is ignored by
stepView / nextReadyStep / tick; the last phase ends at `## Problems`.

## HIGH
1. scripts/build-artifact-test.ts:14 lists template files one level deep; dist now has short/*.md ->
   "no orphaned files" fails. Fix: list assets/pr/templates recursively.
2. P3 never sees the short placeholders (lint.ts ~198, ~85): tokens come only from set.texts (the full text),
   which has none for TODO/OUTPUT/EPIC, so short placeholders pass lint and the gate. Fix: P3 tokens from the
   union of set.texts and set.shortTexts, in rulesK2P and checkEpic.

## MED
3. short/OUTPUT.md:7: R-1 serves only AC-1; EPIC requires BR-1 -> C3 always fires. Fix: (AC-1, BR-1).
4. short/TODO.md T-1.1 says record the failing run in EVIDENCE's reproduce section, but with no FAIL row E3
   requires that section to be `None.`. Plan text error. Fix: short EVIDENCE reproduce section `None.`; T-1.1
   records the failing run in TODO's `## Problems` (prepares U7).
5. templates.ts ~92-103: a missing short text (T1) or a T10 problem nulls the whole set -> K1 -> hook "not gated"
   for every packet. Fix: on load drop shortTexts with an info line; T10 stays a templates-check problem.
6. templates.ts ~318: the "wholly committed" K1 check ignores files under short/. Fix: include them.

## LOW
- packet-store.ts ~146 and render.ts ~40/66: String.replace with the title treats `$&`, `$'` as special. Fix:
  replacer function.
- steps.ts ~27: a task line below `## Problems` becomes a bad problems item; desiredSteps checks only bad tasks.
  Fix: refuse the projection on any bad item in the task file.
- cli.ts ~226: `show --short` prints the `{name}` title line. Fix: print without the first line.
- templates.ts ~94: short_dir `..` escapes the set folder. Fix: refuse separators and `..`.

## Deviations
1 accept (T1 escalation = MED-5); 2 reject (C3/E3 are text defects); 3 reject (add the filled-short test);
4 accept; 5 accept (plus HIGH-1); 6 accept.

## Leftovers
CLAUDE.md docs: reject (write them in this unit). show --short: accept with the title line stripped. U7 PB rule:
accept.

## Lead rulings
Fix everything above in U4b, including MED-4 as proposed (failing run goes to `## Problems`) and MED-5 by dropping
shortTexts with an info line. Partial suite before fixes: build-artifact failed (HIGH-1); pr-change-table was
running when the suite was stopped, to be rechecked.
