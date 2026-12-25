The KG server itself refuses a store, new version, promotion or validation that breaks a KG rule, so the guards also hold where hooks are missing

# In short
The knowledge graph (KG) has six checks that refuse a careless write, for example a "fact" that was only guessed from code. Today only small scripts beside Claude Code make these checks, so a machine without the scripts skips them.
After this change the KG server makes the same six checks itself, with the same words. The scripts stay as they are, except one that would answer a refusal with wrong advice.
# Problem
- The checks run only in one script that Claude Code starts before a KG call. Where the script is not installed, the server accepts the call (source: file:src/daemon.ts:623; file:src/tools/promote.ts:31).
- The owner asked for this step after the reduction of the scripts: "ok làm đi" (ok, do it), and in the evening "có, bạn có rất nhiều quota để làm nhé" (yes, you have plenty of quota for it) (source: human:owner 2026-12-24).
- A second script reads the error of a failed KG call and gives advice. It looks for the letters "lock" to find a locked database, and "BLOCKED" holds those letters. In a trial, a refusal sent by the server made it say "Database may be locked by another process. Try: kg stop, then kg serve". Following that stops the KG for every open session (source: file:.claude/hooks/kg-tool-failure.sh:21).
# Goal
A KG call from an agent that breaks one of the six rules is refused by the server with the reason the script gives today, also when no script is installed, and no check becomes weaker.
# Terms
- KG server: the program that answers KG calls. It has a session part for each Claude session and one shared part.
- Shared part: the part of the KG server that owns the data of one project and serves all its sessions.
- Session part: the part of the KG server that belongs to one Claude session. It starts and ends with the session.
- Guard script: the script that Claude Code runs before a KG call and that refuses a call that breaks a rule.
- Advice script: the script that Claude Code runs after a failed KG call and that adds one line with a likely cause and fix.
- Store: the call that saves a new piece of knowledge.
- New version: the call that replaces the text of a stored piece and keeps the old text.
- Promotion: the call that raises a stored piece to a higher level of trust.
- Validation: the call that confirms or refutes a stored piece.
- `validation`: the error code in a KG answer that means "correct the call and send it again"; repeating the same call does not help.
- Kind: what a piece of knowledge is, for example a fact, a rule, a workflow, an insight or a question.
- Source: the note in a store that says where the knowledge comes from, for example `user-confirmed:` or `observed:`.
- `user-confirmed:`: the source of something the person said is true.
- `observed:`: the source of something an agent saw, for example in code.
- `code-review:`: the source of something found while reading a change.
- `discussion-with-user:`: the source of something that came up in a talk with the person.
- Topic list: the call that shows the stored pieces with their topics, so that a new piece reuses an existing topic.
- Helper agent: a second Claude that the main one starts inside its session for one task.
- Model request: one call to the model. Each one reads the whole conversation again.
- Relation: a link that says how two things belong together, for example "Betslip depends on Wallet".
- Bead: one tracked piece of work in the KG, for example a bug.
- Decision: a stored choice with its reason.
- Lesson: a stored coding tip an agent learned while working.
- Web page call: a request the KG's own web page sends. It has an address of its own on the shared part, apart from the KG calls of agents.
- Sync: the exchange of stored knowledge between teammates through git.
# Users
- Agents that write to the KG, with or without the scripts.
- The owner and teammates, who rely on what is stored.
# User journey
1. An agent sends a store that breaks a rule, on a machine without the guard script.
2. The server refuses it, names each broken rule and says how to fix the call. Nothing is saved.
3. The agent corrects the call and sends it again. The server saves it.
# Business rules
- [BR-1] A store is refused until the topic list was read in the same session. Example: the first KG call of a session is a store; the answer is "Call knowledge_list first to check existing domains before storing".
- [BR-2] A store is refused when its kind and its source do not fit. An insight or a question needs one of the four sources in Terms; a fact, a rule or a workflow may not come from `observed:` or `code-review:`. Example: a fact with an `observed:` source is refused.
- [BR-3] A store that names two or more things is refused without a relation between them. Example: a store that names "Betslip" and "Wallet" and no relation is refused.
- [BR-4] A new version may not change the kind to insight or question. Example: turning a stored rule into a question is refused.
- [BR-5] A promotion is refused unless its reason names a document, a code place, a test and a task. Example: a reason with only a document is refused, and the answer names the three that are missing.
- [BR-6] A validation is refused without evidence. A text of only spaces counts as empty, as the server already treats it when the kind of evidence is named. Example: "confirm" with no evidence is refused.
- [BR-7] The server uses the words of the guard script, and one refusal names every broken rule of the call. Example: a store that breaks BR-1, BR-2 and BR-3 gets the three reasons in one answer. The answer carries the error code `validation`, the mark the KG already uses for a mistake in the call that the agent can fix.
- [BR-8] The session part remembers that the topic list was read. It forgets when it restarts, normally once after a new KG version is installed; then the next store is refused once and the agent reads the list again. Example: an agent reads the list, the KG is updated, and its next store asks for the list again.
- [BR-9] The server judges the topic list per session, not per helper agent, because without the scripts it cannot tell a helper from the main agent. The guard script still judges each helper on its own. Example: the main agent read the list; a helper's store passes the server, and where the script is installed the script still asks the helper to read the list.
- [BR-10] The guard script stays as it is. Taking rules out of it would not remove a registration, because the same script also marks which helper made a call. It would save one short process per new version, promotion and validation, and a machine with an older KG would lose the check. Example: with the script installed, a wrong store is refused before it reaches the server, as today.
- [BR-11] The advice script says nothing about a refusal of the six rules, because the refusal already says what to do. Example: after "BLOCKED: Call knowledge_list first" no line about a locked database follows. Other failures get their advice as today.
- [BR-12] The rules apply to the KG calls an agent makes. They do not apply to pieces that arrive by sync, to beads, decisions and lessons, which have calls of their own, or to a web page call. Example: a teammate's fact with the source `observed:` still arrives by sync.
- [BR-13] A caller that does not say whether the topic list was read is not judged by BR-1; the other rules still apply. This is the case for a session part from before the update and for a program, such as a test, that sends a KG call straight to the shared part. Example: a session that still runs the old version is not refused for BR-1 by the server.
- [BR-14] In the other direction, a new session part that meets a shared part from before the update keeps working, and only the guard script checks its calls until the shared part restarts. Installing a new version stops the shared part, so this is normally over at the next KG call. Example: a store made before that restart is saved as today.
# Assumptions & Constraints
Assumptions (including external dependencies):
- The reduction of the scripts (bead `knowle-jmkfenu`) is merged before this change is merged; building may start on a local base that contains it.
- `knowle-jmkfenu`: the tracked piece of work that joined the six older guard scripts into one.
- Thinning the guard script would save little. Counting the call names in the activity logs (files with one line per tool call) of 15 projects on the owner's machine, from March to December 2026, gives 1,229 stores, 333 new versions, 32 validations and no promotion. A store needs the script anyway, so about 365 short processes would have been saved in nine months. The method and the counts are attached to this change as proof.
Constraints:
- No check becomes weaker, with or without the scripts.
- No text is added to a call that succeeds, and none to the start of a session, so the stored prompt of the model provider stays valid. A refusal costs the agent one more model request, as it does today.
- What the rules ask for does not change, except the blank evidence named in BR-6.
# Out of scope
- Changing what the rules are.
- Removing or thinning the guard script.
- Checking the web page's own calls. No button of the page makes them.
- Protection against a program that sets out to get around the rules.
# Acceptance criteria
- [AC-1] When no script is installed and an agent sends a call that breaks one of BR-1 to BR-6, then the server refuses it with the reason and nothing is saved or changed; this is shown for each rule.
- [AC-2] When no script is installed and an agent sends a correct store, new version, promotion and validation, then each goes through.
- [AC-3] When a call breaks several rules, then one answer names each of them, in the words of the guard script and with the error code `validation`.
- [AC-4] When the server refuses a call for one of the six rules, then the advice script adds nothing; when a KG call fails for another cause, then its advice comes as today.
- [AC-5] When a teammate's piece that breaks a rule arrives by sync, or an agent makes a bead, a decision or a lesson without reading the topic list, then it is saved. When a web page call breaks one of the six rules, then it is answered as before this change.
- [AC-6] When the scripts are installed, then the guard script refuses the same calls as before this change.
- [AC-7] When a caller does not say whether the topic list was read, then a store that keeps the other rules goes through, and one that breaks another rule is refused.
- [AC-8] When the session part restarts after the topic list was read, then the next store is refused once with the BR-1 reason, and goes through after the list is read again.
- [AC-9] When the main agent read the topic list and no script is installed, then a store by its helper goes through.
- [AC-10] When a new session part sends a correct store to a shared part from before the update, then the store is saved as today.
