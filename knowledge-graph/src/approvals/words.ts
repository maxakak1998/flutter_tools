/**
 * Terminal answers (board-approvals, choice 7): the owner's own message must name the record and carry the matching word.
 * "reject 3f9a1c2e" cannot approve; "don't approve 3f9a1c2e yet" cannot approve (it holds a negation).
 */
import { words, YES_WORDS } from '../pr/consent.js';

const APPROVE = new Set(['approve', 'approved', 'accept', 'yes', 'ok', 'okay', 'duyệt', 'duyet', 'đồng']);
const REJECT = new Set(['reject', 'rejected', 'no', 'not', "don't", 'dont', 'không', 'chưa', 'đừng', 'chối']);

const wordsOf = (t: string): string[] => t.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);

/** Does the message name the id as a word? */
export function namesId(words: string, id: string): boolean {
  return wordsOf(words).includes(id.toLowerCase());
}

/**
 * The message counts for `answer` when it names the id, holds no `?`, and for approve holds an approve word and no reject or
 * negation word; for reject holds a reject word and no approve word.
 */
const REPLY_YES = new Set([...YES_WORDS, 'approve', 'approved', 'accept', 'duyệt', 'duyet']);
const REPLY_FILLER = new Set(['the', 'and', 'và', 'đi', 'please', 'nhé', 'luôn', 'merge', 'it', 'looks', 'fine']);

/**
 * A plain reply to the question line `Approve <point> <id>?` (BR-4): it holds no `?`; any no word rejects; it approves only
 * with at least one yes word, no no word, and every other word a filler word. Anything else settles nothing (null).
 */
export function replyAnswer(text: string): 'approve' | 'reject' | null {
  if (text.includes('?')) return null;
  const w = words(text);
  if (w.some(x => REJECT.has(x))) return 'reject';
  return w.some(x => REPLY_YES.has(x)) && w.every(x => REPLY_YES.has(x) || REPLY_FILLER.has(x)) ? 'approve' : null;
}

export function answersWith(words: string, id: string, answer: 'approve' | 'reject'): boolean {
  if (words.includes('?') || !namesId(words, id)) return false;
  const w = wordsOf(words);
  const a = w.some(x => APPROVE.has(x));
  const r = w.some(x => REJECT.has(x));
  return answer === 'approve' ? a && !r : r && !a;
}
