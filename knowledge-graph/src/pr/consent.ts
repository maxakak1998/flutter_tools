/**
 * The person's consent to close a bead without proof, or to drop its packet (Epic knowle-z2lrhvq). Pure: it reads person
 * records (see person-prompt.ts) and answers yes or no; it never prints and never touches a file.
 *
 * A record consents in one of two strict forms (BR-3):
 *  - command: every word is a close, drop or filler word or a bead name, with one close or drop word (never both) and one
 *    bead name, and no question mark;
 *  - yes: the record is a reply to a consent question, and every word of it is a yes word.
 * The newest record that names the bead decides. Only the last 20 records, made at most 30 minutes ago, count.
 */

export const CONSENT_WINDOW_MS = 30 * 60 * 1000;
export const CONSENT_RECORDS = 20;
/** A question keeps at most this many words of at most this many characters (20 = the record bound; 64 is well above a full ref). */
export const MAX_QUESTION_WORDS = 20;
export const MAX_QUESTION_WORD_LENGTH = 64;

export const CLOSE_WORDS = ['close', 'đóng'];
export const DROP_WORDS = ['drop', 'abandon', 'bỏ', 'hủy', 'huỷ'];
export const FILLER_WORDS = ['the', 'bead', 'beads', 'and', 'và', 'đi', 'please'];
export const YES_WORDS = ['có', 'yes', 'y', 'ok', 'okay', 'được', 'ừ', 'go', 'đồng', 'ý'];

export type ConsentKind = 'close' | 'drop';

/** The question line a person's reply can answer: a close or drop consent, or `Approve <point> <id>?` (an approval record). */
export type QuestionKind = ConsentKind | 'approve';

export interface ConsentQuestion { kind: QuestionKind; words: string[]; fp: string }
/** The fields of a person record the judgment reads. */
export interface ConsentRecord { at: string; words: string; long?: boolean; q?: ConsentQuestion; reply?: boolean }
/** `why` is the fault of the newest record that names the bead when it is no consent; '' when it consents or no record names the bead. */
export interface Consent { kind: ConsentKind | null; at: string; reason: string; why: string }

/** NFC, lower case, ’ to ', then runs of letters, digits, apostrophes and hyphens. */
export function words(text: string): string[] {
  return text.normalize('NFC').toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}'-]+/gu) ?? [];
}

const QUESTION_PREFIX: Array<[string, ConsentKind]> = [['drop and close without proof:', 'drop'], ['close without proof:', 'close']];

/**
 * The consent question the last non-empty line of `text` holds, else null: lower-cased, stars, underscores, quotes,
 * backticks and spaces around the line removed, ending with `?`; the words after the colon are returned (they must be
 * bead names, which `consentFor` checks). More than 20 words, or a word of more than 64 characters: null (fails closed).
 */
export function parseQuestion(text: string): { kind: QuestionKind; words: string[] } | null {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const line = lines[lines.length - 1].normalize('NFC').toLowerCase().replace(/^[\s*_"'`“”‘’]+|[\s*_"'`“”‘’]+$/g, '');
  if (!line.endsWith('?')) return null;
  const ap = /^approve (epic|output|handover|release|recheck) ([0-9a-f]{8})\?$/.exec(line);
  if (ap) return { kind: 'approve', words: [ap[1], ap[2]] };
  for (const [prefix, kind] of QUESTION_PREFIX) {
    if (!line.startsWith(prefix)) continue;
    const w = words(line.slice(prefix.length));
    if (w.length === 0 || w.length > MAX_QUESTION_WORDS || w.some(x => x.length > MAX_QUESTION_WORD_LENGTH)) return null;
    return { kind, words: w };
  }
  return null;
}

/** The short name of a ref: the part after its last hyphen (`knowle-cblbeck` gives `cblbeck`). */
function shortOf(ref: string): string { return ref.slice(ref.lastIndexOf('-') + 1); }

/** Does `word` name `ref` (its full ref or its short name)? */
function names(word: string, ref: string): boolean {
  const r = ref.toLowerCase();
  return word === r || word === shortOf(r);
}

/** The most unaccepted words one `why` names. */
const MAX_WHY_WORDS = 5;

/** `consentFor`'s verdict on one record for `ref`: whether it names the bead, the kind it consents to, and why it does not. */
function judge(rec: ConsentRecord, ref: string, known: (w: string) => boolean): { names: boolean; kind: ConsentKind | null; why: string } {
  if (rec.long) return { names: true, kind: null, why: 'it is longer than 500 characters' };
  const w = words(rec.words);
  const q = rec.reply && rec.q && rec.q.kind !== 'approve' && rec.q.words.length > 0 && rec.q.words.every(known) ? rec.q : null;
  const ownNames = w.some(x => names(x, ref));
  const questionNames = !!q && q.words.some(x => names(x, ref));
  if (!ownNames && !questionNames) return { names: false, kind: null, why: '' };
  if (rec.words.includes('?')) return { names: true, kind: null, why: 'it holds a question mark' };
  // (a) command
  const close = w.some(x => CLOSE_WORDS.includes(x));
  const drop = w.some(x => DROP_WORDS.includes(x));
  const named = w.some(known);
  const accepted = (x: string): boolean => CLOSE_WORDS.includes(x) || DROP_WORDS.includes(x) || FILLER_WORDS.includes(x) || known(x);
  if (ownNames && (close !== drop) && named && w.every(accepted)) {
    return { names: true, kind: drop ? 'drop' : 'close', why: '' };
  }
  // (b) yes
  if (q && questionNames && w.length > 0 && w.every(x => YES_WORDS.includes(x))) return { names: true, kind: q.kind as ConsentKind, why: '' };
  // no consent: the first fault, in a fixed order
  if (close && drop) return { names: true, kind: null, why: 'it holds both a close and a drop word' };
  const bad = w.filter(x => (ownNames ? !accepted(x) : !YES_WORDS.includes(x)));
  if (bad.length > 0) return { names: true, kind: null, why: `words not accepted: ${bad.slice(0, MAX_WHY_WORDS).join(', ')}${bad.length > MAX_WHY_WORDS ? '...' : ''}` };
  return { names: true, kind: null, why: 'it holds no close or drop word' };
}

/**
 * Did the person consent to closing or dropping `ref`? `records` are one root's person records, oldest first;
 * `beadNames` the refs of every bead of the project (`ref` itself always counts as a bead name). The newest record of the
 * last 20, made at most 30 minutes before `now` (inclusive), that names the bead decides.
 */
export function consentFor(records: ConsentRecord[], ref: string, beadNames: string[], now: Date): Consent {
  const refs = [...new Set([ref, ...beadNames].map(r => r.toLowerCase()))];
  const known = (w: string): boolean => refs.some(r => names(w, r));
  const recent = records.slice(-CONSENT_RECORDS).filter(r => {
    const t = Date.parse(r.at);
    return Number.isFinite(t) && t <= now.getTime() && now.getTime() - t <= CONSENT_WINDOW_MS;
  });
  for (let i = recent.length - 1; i >= 0; i--) {
    const j = judge(recent[i], ref, known);
    if (!j.names) continue;
    return j.kind
      ? { kind: j.kind, at: recent[i].at, reason: `consent: ${j.kind}`, why: '' }
      : { kind: null, at: recent[i].at, reason: 'the newest message that names the bead is no consent', why: j.why };
  }
  return { kind: null, at: '', reason: 'no message of the person names the bead in the last 30 minutes', why: '' };
}

const FORMS_TAIL = '(filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply';

/**
 * The refusal line of a close without proof (`close`) or a packet drop (`drop`) for `ref`: the reason, the question to end the
 * message with and the accepted forms. Pure; the two callers print it, so the two lines share one wording.
 */
export function consentRefusal(action: ConsentKind, ref: string, consent: Consent): string {
  const short = shortOf(ref);
  const why = action === 'drop' && consent.kind === 'close' ? 'it asks to close, not to drop' : consent.why;
  const reason = consent.at === ''
    ? "none of the person's last 20 messages (30 minutes) names it"
    : `the person's newest message naming it is no consent (${why})`;
  return action === 'close'
    ? `Cannot close ${ref} without proof: ${reason} | fix: end your message to the person with the line 'Close without proof: ${ref}?' and close again after they answer yes; accepted forms: 'close ${short}' or 'đóng ${short}' alone ${FORMS_TAIL}`
    : `abandon: dropping ${ref} needs the person's consent: ${reason} | fix: end your message to the person with the line 'Drop and close without proof: ${ref}?' and run it again after they answer yes; accepted forms: 'drop ${short}' or 'bỏ ${short}' alone ${FORMS_TAIL}`;
}

/** BR-8: the time shape the daemon accepts as `person_asked_at`. */
export const PERSON_ASKED_AT_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
