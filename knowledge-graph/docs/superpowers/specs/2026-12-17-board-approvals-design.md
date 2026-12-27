# Approvals on kg board - design

Date: 2026-12-17. Owner-approved in a brainstorm with the lead agent (session 74366c03).

## In short

When an agent needs the owner's yes or no (for example on an Epic, a hand-over or a release), the KG records an
approval point with the state "pending". kg board shows every pending point of the project being viewed; the owner
reads the item and presses Accept or Reject on the board, or answers in the terminal as today. The answer only
changes the KG record. The waiting Claude session learns it by itself: it left a background `kg change wait` running,
which ends when the record changes, and Claude Code wakes the session when a background command ends. Nothing types
into tmux panes.

## Goals

- In the normal case the owner does not have to find the Claude session that waits for them: the session wakes by
  itself. The owner still has to find it when the session was closed or cleared, or the agent did not leave a wait
  running (section 5); in those cases the answer stays in the KG record; the session only does not wake by itself.
- One answer, two doors: the board or the terminal, both write the same record.
- The KG only changes its own state (D12 spirit); no tmux, no pane typing.
- New kinds of approval can be added later without changing the model.

## Non-goals

- Answering free Claude questions that are not KG approval points (an AskUserQuestion box, "type ok force").
- Any self-update or push into a running session from outside.
- A time limit on waiting.

## 1. Approval points (settings)

The `pr` section of `.knowledge-graph/settings.json` gets an `approvals` map: each key names an approval point, each
value says who approves it.

```json
"approvals": {
  "epic":     "owner",
  "output":   "owner",
  "handover": "owner",
  "release":  "owner"
}
```

- The setting is the one switch for the stops (amended by knowle-9xbm4fb on 2026-12-24, which replaces the knowle-d0n51rt rule of 2026-12-21): `owner` means stop and record, `agent` means no stop and no record.
- `agent`: no approved record is needed for the step to pass, the agent does not stop for the person, and `kg change ask` writes nothing.
- `owner`: the owner must answer; the gate refuses the step that needs it until an `approved` record matches.
- Some points are locked to `owner` by the KG whatever the file says (the hand-over of an urgent packet, as today).
- A new point is one new key plus the place where the gate checks it. Policy (locked, stricter-only) follows the
  existing settings policy rules: another layer may turn a point to `owner`, never back to `agent`.
- Defaults (knowle-9xbm4fb, 2026-12-24; output changed by knowle-mblbd9v, 2026-12-25): epic `owner`, output `agent`, handover `owner`, release `agent`.
  The install closes the open questions the agent now decides (`kg projects close-asks`). This repository sets all four to `agent` (`release` since 2026-12-27, before that `owner`). The shared file replaces a
  built-in value in both directions; another layer may only raise a point to `owner`.

## 2. Approval record (one shape for every kind)

Stored under the project's `.knowledge-graph/state/approvals/<id>.json` (machine-local state, like packets).

| Field | Meaning |
|---|---|
| `id` | 8-hex id shown on the board and in commands |
| `kind` | `epic`, `output`, `handover`, `release`, ... |
| `subject` | what is approved and its hash (Epic text hash, change diff hash, release commit) |
| `bead`, `packet` | the work it belongs to |
| `asked_by` | session id that asked; the time asked |
| `status` | `pending`, `approved`, `rejected` (with the owner's reason), `stale` |
| `via` | `board` or `terminal`; the time answered |

- `stale`: the subject changed after the answer (its hash no longer matches), so the answer no longer counts and the
  point is pending again. The gate does not count an answer given for version A as an answer for version B. A record
  is also `stale` when it was closed without an answer: replaced by a newer question (`replaced_by`), or closed by
  `kg projects close-asks` because the agent decides its point now (`reason`).
- The gate asks one generic question: does approval point X of this work have an `approved` record whose subject hash
  matches the current subject?

## 3. Asking

- `kg change ask <kind> [--packet ID]` creates a `pending` record for the current subject and prints its id.
- The gate enforces the ask: a step that needs an `owner` point with no record refuses with the line that names
  `kg change ask <kind>`.
- The agent then starts `kg change wait <id>` as a background command and ends its turn.
- Person stops (amended by knowle-9xbm4fb on 2026-12-24): `pr.approvals.<point>` decides. `owner` means stop and record: at the Epic, output contract, hand-over and release the agent runs `kg change ask <point>` (the Epic: `bead write` first, then `ask epic --bead`) and ends its message with the line `Approve <point> <id>?`. `agent` means no stop and no record: `ask` prints `<point>: the agent decides here; no approval needed`, exits 0 and writes nothing. The hand-over of an urgent packet is the owner's whatever the setting says. `--review agent` adds the checks V1 to V5 and decides no stop.

## 4. Answering

- Board: the card shows the kind, the bead, a link that opens the item to read (Epic, account, change), and Accept and
  Reject buttons; Reject asks for a reason. The board server writes the record (`via: board`).
- Terminal: the owner tells the session; the agent records it with `kg change approve <id>` / `reject <id> --reason`,
  accepted only when a prompt typed by the owner was recorded after the ask (the rule `kg change review --person`
  already uses).
- Plain reply (amended by knowle-d0n51rt on 2026-12-21): the person's first message after the line `Approve <point> <id>?` settles that record without naming the id: any no word rejects; at least one yes word, no no word and only filler words approves; anything else settles nothing. A reply to the question line of another record or point counts for none, and is never consent to close or drop a bead.
- Answering through one door removes the card from the other: both read the same record.

## 5. Waking the session

- `kg change wait <id>` watches the record file (fs.watch, no polling loop, no time limit) and exits when the status
  is no longer `pending`, printing the status and the reason.
- Claude Code wakes a session when a background command ends, so the agent reads the answer and goes on.
- If the session was closed or cleared, the wait died with it; nothing is lost: the record holds the answer, the gate
  reads the record, and the next session on that bead is told at start ("approved by the owner via board").
- A Stop hook reminds an agent that ends its turn with a `pending` record of its own and no running wait.

## 6. Keeping agents from approving

- The board's answer endpoint takes only requests carrying the page's token (new on each `kg board` start) and the
  board's own Origin.
- A PreToolUse hook refuses Bash commands that call the board's answer endpoint, and `kg change approve` without an
  owner prompt after the ask.
- Limit, stated plainly: this stops an agent that errs or hurries, the same level as the person-prompt rule today; a
  process set on harm on the same machine can forge local state.

## 7. Board

- A "Waiting for you" card per pending record of the selected project (with the questions of knowle-1x57bbe).
- The board stays read-only for everything except writing an approval answer.
- Live update as today (poll every 5 s).

## 8. Proof the plan must include

- A red run for each gate refusal (owner point, no record; stale record).
- A run where a background `kg change wait` is left for more than one hour, the owner approves on the board, and the
  session is woken (attached capture), to prove Claude Code has no hidden limit on background commands.
- Board answer refused without the token or from another Origin; the hook refuses a curl to the endpoint.

## Order

Built after knowle-1x57bbe (board truth and Jira layout) merges, because both change src/board/.
