import type { ReverseEvidence, ReverseEvidenceKind, ReverseSource } from './types';

export function evidenceId(stepIndex: number | undefined, kind: ReverseEvidenceKind, suffix?: string | number): string {
  const upper = kind.toUpperCase();
  const base = stepIndex === undefined ? `DOC-${upper}` : `S${stepIndex}-${upper}`;
  return suffix === undefined ? base : `${base}-${suffix}`;
}

export function addEvidence(list: ReverseEvidence[], ev: ReverseEvidence): string {
  const exists = list.find((x) => x.id === ev.id);
  if (exists) return ev.id;
  list.push(ev);
  return ev.id;
}

export function makeEvidence(
  source: ReverseSource,
  kind: ReverseEvidenceKind,
  text: string,
  stepIndex?: number,
  suffix?: string | number,
): ReverseEvidence {
  return { id: evidenceId(stepIndex, kind, suffix), source, stepIndex, kind, text };
}

export function evidenceLabel(ev: ReverseEvidence): string {
  const step = ev.stepIndex ? `步骤 ${ev.stepIndex}` : '文档';
  return `${ev.id}（${step} · ${ev.kind}）`;
}
