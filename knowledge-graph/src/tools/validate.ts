import { IStorage } from '../storage/interface.js';
import { ValidateResult, log } from '../types.js';
import { computeConfirmation } from '../engine/confidence.js';
import {
  EVIDENCE_KINDS, REFUTE_KIND_REFUSAL, EMPTY_EVIDENCE_REFUSAL, CONFIRM_KIND_REFUSAL, beadRefusal,
  formatVerdict, mergeVerdicts, nextAt, parseVerdict, textMark, type EvidenceKind,
} from '../verdicts.js';

interface LearningConfig {
  autoPromoteConfidence: number;
  autoPromoteValidations: number;
  confirmationBoost: number;
  refutationPenalty: number;
  hypothesisInitialConfidence: number;
}

/** The confidence a note refuted on evidence gets: the same value a refuted note has when it first arrives by sync. */
const REFUTED_CONFIDENCE = 0.05;
const DOUBT_NEXT_STEP = 'Ask the owner in the chat whether this note still holds, then confirm it with evidence_kind owner, or evolve or refute it.';

export async function handleValidate(
  storage: IStorage,
  id: string,
  action: 'confirm' | 'refute',
  learningConfig: LearningConfig,
  evidence?: string,
  context?: string,
  who: { kind?: string; by?: string } = {},
): Promise<ValidateResult> {
  const chunk = await storage.getChunk(id);
  if (!chunk) throw new Error(`Chunk not found: ${id}`);

  const kind = who.kind;
  const named = EVIDENCE_KINDS.includes(kind as typeof EVIDENCE_KINDS[number]);
  if (action === 'refute') {
    if (!named) throw new Error(REFUTE_KIND_REFUSAL);
    if (chunk.issue_ref) throw new Error(beadRefusal(chunk.issue_ref));
  } else if (kind !== undefined && (!named || kind === 'reasoning')) {
    throw new Error(CONFIRM_KIND_REFUSAL);
  }
  if ((action === 'refute' || kind !== undefined) && !evidence?.trim()) throw new Error(EMPTY_EVIDENCE_REFUSAL);

  const stored = (kind ?? 'unstated') as EvidenceKind;
  const line = formatVerdict({
    kind: stored, action,
    by: who.by === 'dashboard' ? 'dashboard' : `agent:${who.by ?? 'unknown'}`,
    at: nextAt(chunk.verdicts), mark: textMark(chunk.content), text: evidence ?? '',
  });
  const others = (chunk.verdicts ?? []).filter((v) => { const p = parseVerdict(v); return !p || p.kind !== stored || p.action !== action; });
  const verdicts = mergeVerdicts(others, [line], chunk.content);

  const now = new Date().toISOString();
  let newConfidence = chunk.confidence;
  let newValidationCount = chunk.validation_count;
  let newRefutationCount = chunk.refutation_count;
  let newLifecycle = chunk.lifecycle;
  let autoPromoted = false;
  let promotionDetails: { reason: string } | undefined;
  const doubt = action === 'refute' && kind === 'reasoning';

  if (action === 'confirm') {
    newValidationCount += 1;
    newConfidence = computeConfirmation(chunk.confidence, chunk.validation_count, learningConfig.confirmationBoost);

    // Lifecycle state machine: auto-promote hypothesis -> validated
    if (newLifecycle === 'hypothesis' &&
        newValidationCount >= learningConfig.autoPromoteValidations &&
        newConfidence >= learningConfig.autoPromoteConfidence) {
      newLifecycle = 'validated';
      autoPromoted = true;
      promotionDetails = { reason: `Auto-promoted: ${newValidationCount} validations, confidence ${newConfidence.toFixed(3)}` };
    }

    // Revive refuted chunks back to hypothesis; named evidence does it in one call
    if (newLifecycle === 'refuted' && kind !== undefined) {
      newLifecycle = 'hypothesis';
      newConfidence = Math.max(newConfidence, learningConfig.hypothesisInitialConfidence);
    } else if (newLifecycle === 'refuted' && newConfidence >= 0.2) {
      newLifecycle = 'hypothesis';
    }
  } else if (!doubt) {
    // reality or owner: one call hides the note
    newRefutationCount += 1;
    newConfidence = REFUTED_CONFIDENCE;
    newLifecycle = 'refuted';
  }

  // A doubt stores the verdict only: a new last_validated_at would raise the decayed confidence.
  await storage.updateChunk(id, doubt ? { verdicts } : {
    confidence: newConfidence,
    validation_count: newValidationCount,
    refutation_count: newRefutationCount,
    last_validated_at: now,
    lifecycle: newLifecycle,
    verdicts,
  });

  if (context) log(`Validation context for ${id}: ${context}`);
  log(`Validated chunk ${id}: action=${action}, kind=${stored}, confidence=${newConfidence.toFixed(3)}, lifecycle=${newLifecycle}`);

  return {
    id,
    action: action === 'confirm' ? 'confirmed' : doubt ? 'doubted' : 'refuted',
    confidence: Math.round(newConfidence * 1000) / 1000,
    validation_count: newValidationCount,
    refutation_count: newRefutationCount,
    lifecycle: newLifecycle,
    auto_promoted: autoPromoted,
    promotion_details: promotionDetails,
    ...(doubt ? { next_step: DOUBT_NEXT_STEP } : {}),
  };
}
