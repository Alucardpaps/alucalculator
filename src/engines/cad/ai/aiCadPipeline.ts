/**
 * AeGiS 3D AI generation loop: one model call, tolerant extraction, strict validation,
 * geometric checks, and at most one automatic repair round that sends the precise
 * errors/warnings back to the model. A failed generation throws AiCadGenerationError
 * with the full issue list; it never returns a partial or substitute model.
 *
 * The chat function is injected so the loop is tested with recorded answers
 * (src/tests/aiCadPipeline.test.ts). Heuristic Tier (AGENTS.md §6).
 */

import type { ChatMessage } from '@/lib/ai/providers';
import {
  type AiCadDoc,
  type AiCadIssue,
  type CheckPart,
  type ScenePartLike,
  type ValidateOptions,
  applyEditsToScene,
  buildRepairMessage,
  checkGeometry,
  extractJson,
  partsForCheck,
  validateCadDocument,
} from './aiCadSchema';
import { engineeringChecks } from './aiFeaturePart';

export interface ChatCallResult {
  text: string;
  /** Provider stop reason when known ("length", "max_tokens", "MAX_TOKENS" mean truncated). */
  stopReason?: string;
}

export type AiCadChat = (messages: ChatMessage[], round: number) => Promise<ChatCallResult>;

export type AiCadFailureCode = 'empty' | 'parse' | 'truncated' | 'invalid';

export class AiCadGenerationError extends Error {
  readonly code: AiCadFailureCode;
  readonly issues: AiCadIssue[];
  readonly rounds: number;
  readonly rawText: string;
  constructor(code: AiCadFailureCode, issues: AiCadIssue[], rounds: number, rawText: string) {
    const head =
      code === 'truncated'
        ? 'The AI answer was cut off before the JSON was complete.'
        : code === 'empty'
          ? 'The AI returned an empty answer.'
          : code === 'parse'
            ? 'The AI answer is not valid JSON.'
            : 'The AI answer does not match the CAD schema.';
    const list = issues.filter((i) => i.severity === 'error').slice(0, 12).map((i) => `• ${i.path ? `${i.path}: ` : ''}${i.message}`);
    super([head, ...list].join('\n'));
    this.name = 'AiCadGenerationError';
    this.code = code;
    this.issues = issues;
    this.rounds = rounds;
    this.rawText = rawText;
  }
}

const TRUNCATION_STOPS = new Set(['length', 'max_tokens', 'MAX_TOKENS', 'max_output_tokens']);

export interface AnswerEvaluation {
  doc: AiCadDoc | null;
  /** Errors and geometry warnings; non-empty triggers the repair round. */
  issues: AiCadIssue[];
  /** Informational notes (unit strings converted), never a reason to repair. */
  notes: string[];
  truncated: boolean;
  parseError?: string;
}

/** Geometry checks for any validated document. */
export function checkDocGeometry(doc: AiCadDoc, scene: ScenePartLike[] = []): AiCadIssue[] {
  if (doc.format === 'feature') return engineeringChecks(doc.part);
  if (doc.format === 'assembly') return checkGeometry(partsForCheck(doc.parts), { assembly: true });
  if (doc.format === 'single') return checkGeometry([{ ...doc.part, ref: '(part)' }], { assembly: false });
  const applied = applyEditsToScene(scene, doc);
  const sceneParts: CheckPart[] = applied.parts.map((p) => ({ ...p, ref: p.id }));
  const added = partsForCheck(doc.add, 'add');
  const focus = new Set<string>([...applied.changedIds, ...added.map((a) => a.ref)]);
  const featureIssues = doc.edits.flatMap((e, i) =>
    e.featurePart ? engineeringChecks(e.featurePart).map((x) => ({ ...x, path: `edits[${i}].part${x.path ? `.${x.path}` : ''}` })) : [],
  );
  return [...featureIssues, ...checkGeometry([...sceneParts, ...added], { assembly: true, focus })];
}

export function evaluateAnswer(raw: string, stopReason: string | undefined, opts: ValidateOptions = {}): AnswerEvaluation {
  const stoppedAtLimit = !!stopReason && TRUNCATION_STOPS.has(stopReason);
  const ex = extractJson(raw);
  if (!ex.ok) {
    const truncated = ex.truncated || stoppedAtLimit;
    return {
      doc: null,
      issues: [{ severity: 'error', code: truncated ? 'truncated' : raw.trim() ? 'parse' : 'empty', path: '', message: ex.error }],
      notes: [],
      truncated,
      parseError: truncated ? undefined : ex.error,
    };
  }
  const { doc, issues } = validateCadDocument(ex.value, opts);
  const geometry = doc ? checkDocGeometry(doc, opts.scene) : [];
  return { doc, issues: [...issues, ...geometry], notes: ex.notes, truncated: false };
}

export interface AiCadPipelineResult {
  doc: AiCadDoc;
  /** Remaining warnings of the chosen answer (no errors: errors make it fail). */
  warnings: AiCadIssue[];
  notes: string[];
  /** Number of repair rounds actually run (0 or 1). */
  repairRounds: number;
  /** True when the chosen answer is the repaired one. */
  usedRepair: boolean;
  rawText: string;
}

export interface AiCadPipelineInput {
  messages: ChatMessage[];
  chat: AiCadChat;
  validate?: ValidateOptions;
  maxRepairRounds?: number;
  /** Called before the repair round with the issues being sent back. */
  onRepair?: (issues: AiCadIssue[]) => void;
  /**
   * Extra checks on a schema-valid document, e.g. regenerating a FORMAT D part in the feature
   * kernel. Returned errors make the answer invalid (and go to the repair round).
   */
  postCheck?: (doc: AiCadDoc) => AiCadIssue[] | Promise<AiCadIssue[]>;
}

export async function runAiCadPipeline(input: AiCadPipelineInput): Promise<AiCadPipelineResult> {
  const maxRepair = input.maxRepairRounds ?? 1;
  const attempts: { ev: AnswerEvaluation; text: string }[] = [];
  let messages = input.messages;
  for (let round = 0; round <= maxRepair; round++) {
    const { text, stopReason } = await input.chat(messages, round);
    const ev = evaluateAnswer(text, stopReason, input.validate);
    if (ev.doc && input.postCheck) {
      const extra = await input.postCheck(ev.doc);
      ev.issues.push(...extra);
      if (extra.some((i) => i.severity === 'error')) ev.doc = null;
    }
    attempts.push({ ev, text });
    if (ev.doc && ev.issues.length === 0) break;
    if (round === maxRepair) break;
    input.onRepair?.(ev.issues);
    messages = [
      ...messages,
      { role: 'assistant', content: text.length > 16000 ? text.slice(0, 16000) : text || '(empty)' },
      { role: 'user', content: buildRepairMessage(ev.issues, { truncated: ev.truncated, parseError: ev.parseError }) },
    ];
  }

  let best = -1;
  attempts.forEach((a, i) => {
    if (!a.ev.doc) return;
    if (best < 0 || a.ev.issues.length <= attempts[best].ev.issues.length) best = i;
  });
  const repairRounds = attempts.length - 1;
  if (best < 0) {
    const last = attempts[attempts.length - 1];
    const code: AiCadFailureCode = last.ev.truncated ? 'truncated' : last.ev.issues.some((i) => i.code === 'empty') ? 'empty' : last.ev.parseError ? 'parse' : 'invalid';
    throw new AiCadGenerationError(code, last.ev.issues, repairRounds, last.text);
  }
  const chosen = attempts[best];
  return {
    doc: chosen.ev.doc!,
    warnings: chosen.ev.issues,
    notes: chosen.ev.notes,
    repairRounds,
    usedRepair: best > 0,
    rawText: chosen.text,
  };
}
