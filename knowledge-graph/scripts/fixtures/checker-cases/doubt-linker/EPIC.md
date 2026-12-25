A stored note found wrong is hidden in one call, and a note that is only doubted says so wherever it is read

# In short
When an agent finds that a stored note is wrong, it now says how strong its evidence is. Something it checked, or the owner's own words, hides the note in one call. Reasoning alone leaves the note in place with one short line saying it is in doubt, so the agent can ask the owner in the chat.
The evidence is kept with the note and reaches the other machines of the team.

# Problem
The knowledge graph keeps notes that agents trust and build on. Some of them turn out to be wrong or out of date, and today there is no working way to say so.
- One refute changes almost nothing. A refute lowers a note's confidence by 0.15 (source: file:src/config.ts:102) from a usual start of 0.5 (source: file:src/tools/store.ts:172), and the note is hidden only below 0.2 (source: file:src/tools/validate.ts:53). Each further refute counts a little more, so a normal note goes from 0.5 to 0.35 and then to 0.185: it takes two refutes to disappear (source: file:src/engine/confidence.ts:22).
- The evidence is lost. The reason an agent gives is written to a log file and not kept with the note (source: file:src/tools/validate.ts:67), so the next reader cannot see why a note was refuted or confirmed.
- There is no way to say "I am not sure". An agent that only suspects a note must refute it or stay silent.
- Nobody uses it. In one month of work in seven projects there were 0 refutes, while agents called 12 notes wrong or outdated in their own words; 6 of those were never corrected, and 5 of the 6 were shown to agents again later (source: human:measurement of the transcripts of seven projects for the agreed design of 2026-12-24).
- A refuted note still shows in some places: the list of recent decisions at a session start (source: file:src/tools/state-checkpoint.ts:180), the list of notes linked to no bead (source: file:src/tools/issue.ts:942), the notes a new bead is linked to (source: file:src/tools/issue.ts:249), and the list of rules to confirm when a bead closes (source: file:src/daemon.ts:955). With one-call refutes this would happen far more often.

# Goal
What an agent may do to a stored note depends on how strong its evidence is, and every agent that reads a doubted note sees the doubt.

# Terms
- Agent: an AI session (Claude) working in the project.
- Owner: the person the agent works for.
- Knowledge graph (KG): the store of notes this project keeps for its agents.
- Note: one stored decision, rule, fact or learning.
- `kg query`, `kg issue show`: the terminal commands that search the notes and show one bead.
- Bead: one tracked piece of work in the KG. A bead is not a note.
- Confirm: telling the KG that a note was found true. Refute: telling the KG that a note was found wrong.
- `knowledge_validate`: the KG tool that confirms or refutes a note.
- Confidence: a number from 0 to 1 the KG keeps for each note.
- State: the standing of a note, for example active, hypothesis (not proven yet), validated or refuted. A refuted note is hidden from search.
- Evidence kind: the new answer to "how do you know?". It is one of `reality`, `owner` and `reasoning`.
- `reality`: the agent checked it: the code, a test, or the output of a run.
- `owner`: the owner said it, in words newer than the note.
- `reasoning`: the agent only thinks so; there is nothing to check.
- Doubt: the mark a note gets from a refute with the kind `reasoning`.
- Doubt line: the one short line that shows the doubt where the note is read.
- Hook: a small command Claude Code runs at a fixed moment, which adds a short text to what the agent reads.
- Evolve: changing the text of a note in place; the old text is kept as an archive.
- Supersede: saying that a newer note replaces an older one, which hides the older one.
- Sync folder: the folder of files, kept in git, that carries notes between the machines of a team.
- Merge: joining the changes two machines made to the same note.
- Skill: a how-to text that agents load when they need it. The lifecycle skill (`kg-lifecycle`) explains confirm and refute; the exploring skill (`kg-exploring`) explains how to judge search results.
- Protocol rule: the short table of KG moments that every session loads.
- Prompt cache: the part of the conversation the model provider has already read and charges less for. Text added at the end keeps it; a change in earlier text loses it.
- Tokens (model): the unit in which model text is counted and paid; about four characters of English.

# Users
- Agents, which read notes and find some of them wrong.
- The owner, who answers a doubt in the chat and pays for every text the KG adds.
- Teammates on other machines, who read the same notes.

# User journey
1. An agent reads a note that says a withdrawal needs three steps. It opens the code and sees two steps.
2. If it knows the right text, it evolves the note or stores a new one that supersedes it. If there is nothing to put in its place, it refutes the note with the kind `reality`. The note is gone from search after that one call.
3. Another agent suspects a note about odds is out of date but finds nothing to check. It refutes with the kind `reasoning`. The note stays.
4. The answer to that call tells the agent to ask the owner in the chat.
5. A third agent, before the owner answered, finds the same note. It reads the note with the doubt line, so it does not build on it blindly.
6. The owner says the note is still right. The agent confirms it with the kind `owner`, and the doubt line is gone, on the other machines too after the next sync.

# Business rules
- [BR-1] A refute names its evidence kind and its evidence. A refute without a kind, or with an unknown one, changes nothing and is refused with a message that lists the three kinds and what each means. A refute with empty evidence is refused too. Example: a refute that says only "wrong" as its evidence, with no kind, comes back with "reality, owner, reasoning". (owner, 2026-12-24)
- [BR-2] A refute with the kind `reality` or `owner` hides the note in one call, whatever its confidence was. Example: a note confirmed many times, with confidence 0.95, is refuted once with `reality`; its confidence becomes 0.05, the value a refuted note already gets on a machine that receives it for the first time (source: file:src/sync/sync-base.ts:63), and the next search does not return it. (owner, 2026-12-24; the value 0.05 is the agent's)
- [BR-3] A refute with the kind `reasoning` hides nothing and lowers nothing: the note keeps its confidence, its place in search and its state. It gets a doubt that holds the reason (cut to 200 characters), the date and the session that raised it, and the answer tells the agent to ask the owner in the chat. A later doubt on the same text replaces the earlier one. Example: "the odds rule may be older than the new provider" is kept as a doubt, and the rule still comes up in search. (owner, 2026-12-24)
- [BR-4] A doubted note shows one doubt line of at most 80 characters, about 20 tokens, in these places: search results and the governing rules beside them, the list of notes, the notes of a bead, the recent decisions when work is resumed, the hook texts at a session start, at a prompt and before an edit, and the list of rules to confirm when a bead closes. The terminal commands `kg query` (search) and `kg issue show` (show a bead) show it too. A refuted note never carries the line, because its state already says more. A note without a doubt shows nothing extra, not even an empty field. Example: "in doubt 2026-12-24: the odds rule may be older than the new provider". (owner, 2026-12-24; the list of places is the agent's)
- [BR-5] A confirm clears the doubt. Changing the text of the note (evolve) also ends it, because the doubt was about the old text; changing only its summary or labels does not. A refute with `reality` or `owner` ends it too: the confirm that would bring the note back is newer than the doubt, so the old doubt does not return. A superseded note is hidden with its doubt. In short, the line shows when the note is not refuted, the doubt is about the present text, and no confirm of that text is newer than the doubt. Example: a note is doubted, then its text is corrected; the corrected note shows no doubt line. (owner, 2026-12-24)
- [BR-6] A confirm may name the kind `reality` or `owner`, and then it needs evidence text. `reasoning` or an unknown kind is refused for a confirm, because reasoning alone proves nothing. A confirm that names a kind brings a refuted note back in one call, as an unproven note (state "hypothesis") with a confidence of at least 0.3, the usual start of such a note (source: file:src/config.ts:104). A confirm without a kind works as today: evidence text is asked for by the present hook, and a refuted note may need more than one. Example: a note with confidence 0.95 was refuted by mistake and stands at 0.05; the owner says it holds; one confirm with `owner` returns it to search with 0.3. (agent's proposal, from the owner's rule that strength of evidence decides)
- [BR-7] The latest evidence of a confirm or refute is kept with the note, cut to 200 characters: the newest confirm and the newest refute of each evidence kind, so an answer does not erase an answer of another kind or the opposite answer. A confirm without a kind is kept too, shown with the kind "unstated". That is six texts at most for one note. When the text of the note changes, the kept evidence stays with the note and is marked as being about an earlier text; it no longer counts for or against the present text. An agent can read the full evidence of one note by asking for that note. Example: the owner confirmed a rule on Monday and an agent doubts it on Tuesday; the owner's answer is still there to read. (owner, 2026-12-24; what counts as the same kind of answer is the agent's)
- [BR-8] The evidence and the doubt travel with the note to the other machines. When two machines judged the same note, the merge keeps every answer that BR-7 keeps apart, and one of two answers with the same kind and the same direction: an answer about the present text wins over one about an earlier text whatever their times, and between two about the same text the newer wins. It asks nobody and gives the same result on both machines. So an owner's confirm is replaced only by another owner's confirm, and an owner's refute only by another owner's refute. Example: one machine evolves a note and the owner confirms the new text at 9:00; on the other machine the owner confirmed the old text at 10:00; the 9:00 answer stays, because it is about the present text. The doubt line then follows BR-5: it shows only if the doubt is newer than every confirm of the same text. Examples: the owner confirms on one machine at 9:00 and an agent doubts on another at 10:00: both are kept and the line shows. The doubt comes at 9:00 and the confirm at 10:00: both are kept and no line shows. A machine that still holds an old doubt receives the later confirm: its line goes away and does not come back to the others. One machine evolves the note, the other doubts the old text: the new text wins and shows no line. (owner, 2026-12-24)
- [BR-9] When one machine refutes a note and another confirms it before they sync, both texts are kept, also when both name the same kind. What happens to the note depends on whether the confirm changed its state:
  - The usual confirm changes no state. Then the note ends hidden on both machines and nobody is asked, because the confirm was given without knowing of the refute. A new confirm with a kind brings it back. Example: a `reality` refute at 9:00 on one machine and a `reality` confirm at 10:00 on the other: the note is hidden on both, and both texts can be read.
  - Some confirms do change the state: the third confirm of an unproven note can make it validated. Then the two machines hold two different states, and a person decides, as today for any such clash.
  - A person also decides when both machines changed the text, the labels or the state of the note in different ways, for example one refutes it and the other evolves it. A confirm or a doubt that changes no state is never such a clash: when one machine evolves the note and the other only confirms or doubts the old text, the new text wins and the kept evidence is marked as being about an earlier text.
  These clashes are the one exception to "asks nobody" in BR-8. (agent's proposal)
- [BR-10] A refuted note no longer appears in the four places named under Problem. Two lists that show the state of each note keep showing it: the list of notes, and the notes of a bead. Example: a refuted decision is not among the recent decisions at the next session start. (agent's proposal, needed by BR-2)
- [BR-11] A refuted note can be corrected. When an agent stores a text that is nearly the same as a refuted note, the answer says that the existing note was refuted and that evolving it with the right text brings it back; evolving a refuted note to a different text makes it an active note again. Example: a wrong limit was refuted; the agent evolves the note with the right limit, and search returns it. (agent's proposal, needed by BR-2)
- [BR-12] A bead cannot be refuted, because a bead is closed or edited, not judged. Example: a refute on a bead is refused and names the tools for a bead. (agent's proposal, needed by BR-2)
- [BR-13] The lifecycle skill is written around the three kinds and says: prefer supersede or evolve when there is a right text to put in place, refute when there is none, and ask the owner in the chat after a doubt. The exploring skill no longer tells an agent to refute the note with the lower trust; it says to look for evidence first. The protocol rule gets one short row for "a stored note looks wrong". Example: an agent with two notes that disagree checks the code before it refutes either. (owner, 2026-12-24)
- [BR-14] A machine that still runs an older KG loses nothing: it reads the notes, does not write into the newer project, and after its update it holds the evidence that arrived before the update. Example: a teammate updates a week later; the owner's answers of that week are there and no false clash is reported. (agent's proposal)

# Assumptions & Constraints
Assumptions (including external dependencies):
- The agent states the evidence kind honestly; the KG does not check it. The kept evidence text is what lets a reader judge it.
- The clocks of the team's machines are roughly right. The merge compares times within one kind.
- Another change, planned at the same time, adds a question when a note is stored and lets an agent supersede a note after the fact. This change works without it.
Constraints:
- No new hook, no new search and no extra model call. Nothing is added to the board page.
- The doubt line is added at the end of the conversation, in a tool answer or a hook text, so the prompt cache is kept. The changed tool description and protocol rule are read once at a session start after the update.
- The protocol rule stays within its present limit of 3,000 characters (source: file:scripts/protocol-test.ts:83), and its new row takes at most 160 of them, because the other change adds a row too.
- Refuting a learning (a note about tools and working habits, kept on one machine only) with `reality` or `owner` starts the existing clean-up, which deletes refuted learnings after 14 days (source: file:src/config.ts:119). A confirm with a kind before then keeps it.

# Out of scope
- The question at store time and superseding a note after the fact; they belong to the other change.
- Showing a doubt or evidence on the board page.
- The doubt line in lists meant only for picking a note or for a person: notes linked to no bead, related beads, open promises, the domain overview, the export file and the plain terminal list.
- Reminding anyone of an unanswered doubt.
- Checking whether the stated kind is true.
- A release to the live version.

# Acceptance criteria
- [AC-1] When an agent refutes a note without an evidence kind, with an unknown kind or with empty evidence, then nothing changes and the message says what is missing; for the kind it lists all three. When a confirm names a kind and has empty evidence, or names `reasoning` or an unknown kind, then it is refused in the same way.
- [AC-2] When an agent refutes a note once with `reality` or `owner`, then its confidence is 0.05, the next search does not return it, and it is gone from the four places named under Problem.
- [AC-3] When an agent refutes a note with `reasoning`, then search still returns it in the same place with the same confidence, now with the doubt line, and the answer tells the agent to ask the owner.
- [AC-4] When a doubted note is shown in any place named in BR-4, then it carries one doubt line of at most 80 characters; when no note shown is doubted, then the text is the same as before this change.
- [AC-5] When a doubted note is confirmed, or its text is evolved, then the doubt line is gone; when only its summary or labels change, then it stays.
- [AC-6] When a refuted note is confirmed once with `reality` or `owner`, then search returns it again, with a confidence of at least 0.3.
- [AC-7] When an agent asks for one note, then it reads the kept confirms and refutes of each kind ("unstated" included) with its date, its session, its text, and whether it is about the present text.
- [AC-8] When two machines judge the same note before they sync, then both end with the same evidence, an owner's confirm or refute is replaced only by another one of the same direction as BR-8 says, and nobody is asked except for the clashes listed in BR-9; the doubt line shows on both only if the doubt is newer than every confirm of the present text. When one machine refutes with `reality` or `owner` and the other confirms without changing the state, then after the sync search returns the note on neither machine.
- [AC-9] When an agent stores a text nearly the same as a refuted note, then the answer says the note was refuted; when it evolves that note to a different text, then search returns the corrected note.
- [AC-10] When an agent tries to refute a bead, then it is refused.
- [AC-11] When an agent loads the lifecycle skill, the exploring skill or the protocol rule, then each says what to do with a note that looks wrong, as in BR-13, and the protocol rule stays within its limit.
- [AC-12] When a machine with an older KG received evidence and is then updated, then the evidence is still there after its next write to that note, and no false clash is reported.
