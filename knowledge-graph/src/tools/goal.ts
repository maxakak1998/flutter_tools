// ============================================================
// goal_set tool handler (daemon side).
//
// This handler is a VALIDATE-AND-ECHO trigger, NOT the authoritative writer.
// An MCP tool handler cannot know the Claude Code hook `session_id` (see
// CLAUDE.md "Goal Subsystem" / "identifier model"), so it cannot key the goal
// to the right session. The authoritative per-session write is done by the
// `kg goal bind` PostToolUse hook, which receives `session_id` on stdin.
//
// The handler's job: reject an invalid goal early (so a bad goal never reaches
// the hook) and echo the normalized goal back so Claude gets confirmation.
// ============================================================

import { normalizeGoalInput, type GoalInput } from '../goal-store.js';

export interface GoalSetResult {
  ok: true;
  goal: GoalInput;
  note: string;
}

export function handleGoalSet(input: GoalInput): GoalSetResult {
  const normalized = normalizeGoalInput(input);
  return {
    ok: true,
    goal: normalized,
    note:
      'Session goal recorded by the kg goal bind hook as "set by agent, unverified". It is injected at session ' +
      'start, periodically, before file edits and after compaction. With issue_ref it ends by itself when that ' +
      'bead closes; end a finished goal with goal_clear. `rules` holds the standing rules of the person: omit it to keep the rules of the last goal of the session (also after it ended), pass an empty text to clear them. A subagent or teammate cannot change it: the goal ' +
      'belongs to the lead session.',
  };
}

export interface GoalClearResult {
  ok: true;
  reason: string;
  note: string;
}

/** goal_clear (spec 5.6): validate-and-echo; the `kg goal bind` hook archives the goal. */
export function handleGoalClear(input: { reason?: string }): GoalClearResult {
  const reason = (input.reason ?? '').trim();
  if (!reason) throw new Error('reason is required and cannot be empty');
  return {
    ok: true,
    reason,
    note: "The kg goal bind hook archives this session's goal with this reason. A subagent's or teammate's call is refused: the goal belongs to the lead session.",
  };
}
