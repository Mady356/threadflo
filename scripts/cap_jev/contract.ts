import { createHash } from 'node:crypto';
import type { JevJudgment } from '../../lib/vision/jev-experiment/client';

export const ORIGINAL_PROTOCOL = '3daa790bca4d9a652202f73282e9e1c7a1a6256aa675cbda3eb4879b77fcbacd';
export const ORIGINAL_BASE = '568c5b5cb7600c57352364d7922c2a5afe581d7b';
export const ACCEPTED = ['exact_visual_design', 'same_design_different_colourway', 'bespoke_derivative'];
export const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  return JSON.stringify(value);
}
export type ImageRef = { file: string; sha256: string; preparedFile: string; preparedSha256: string; width: number; height: number };
export type PairTask = { id: string; group: 'retrieval' | 'anonymous_pair'; query?: string; candidate?: string; originalRank?: number;
  dinoScore?: number; anonymousPair?: string; left: ImageRef; right: ImageRef; requestFile: string; requestSha256: string };
export type Protocol = {
  schema: string; sourceBase: string; sourceProtocol: string; sourceArtifacts: Record<string, string>;
  adapterFiles: Record<string, string>; promptVersion: string; model: string; questions: unknown;
  rule: { minChoiceConfidence: number; minEnoughEvidence: number; accepted: string[]; order: string; maxUsd: number; timeoutMs: number };
  tasks: PairTask[]; hash: string;
};
export type PairResult = {
  taskId: string; status: 'blocked' | 'live' | 'execution_failure'; decision: 'accepted' | 'explicit_rejection' | 'model_abstention' | null;
  judgment: JevJudgment | null; rawResponseFiles: string[]; error: string | null; unsupportedFields: string[];
};
export function validateProtocol(protocol: Protocol) {
  const { hash, ...body } = protocol;
  if (digest(canonical(body)) !== hash || protocol.sourceProtocol !== ORIGINAL_PROTOCOL || protocol.sourceBase !== ORIGINAL_BASE) {
    throw Error('Frozen verifier protocol changed');
  }
}
export function normalizedRequest(body: any) {
  const reference = body.state.reference, candidate = body.state.candidate;
  const replace = (value: unknown): unknown => {
    if (typeof value === 'string') return value.split(reference).join('opaque-reference').split(candidate).join('opaque-candidate');
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
    return value;
  };
  return { ...body, state: replace(body.state), assets: { reference: body.assets[reference], candidate: body.assets[candidate] },
    questions: replace(body.questions) };
}
export function decision(judgment: JevJudgment): PairResult['decision'] {
  if (judgment.error) return null;
  if (ACCEPTED.includes(judgment.relationship)) return 'accepted';
  return judgment.relationship === 'different_design' ? 'explicit_rejection' : 'model_abstention';
}
/** Only a complete five-pair execution can establish the resulting suggestion. */
export function selectSuggestion(tasks: PairTask[], results: PairResult[]) {
  if (tasks.length !== 5) throw Error('Expected the complete frozen top five');
  const rows = tasks.map(task => ({ task, result: results.find(r => r.taskId === task.id) }));
  if (rows.some(r => r.result?.status !== 'live')) return { status: 'unmeasured', first: null, relationship: null };
  const accepted = rows.find(r => r.result?.decision === 'accepted');
  return { status: accepted ? 'suggested' : 'abstained', first: accepted?.task.candidate ?? null,
    relationship: accepted?.result?.judgment?.relationship ?? null };
}
