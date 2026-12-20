/** 逆向工程证据模型：所有输入统一归一化后供推断与渲染使用 */
export type ReverseSource = 'html' | 'markdown' | 'manifest' | 'reverse-json' | 'screenshot' | 'guide';
export type ReverseEvidenceKind = 'title' | 'caption' | 'note' | 'url' | 'image' | 'api' | 'target' | 'meta';
export type ReverseFindingSection = 'usecase' | 'page' | 'control' | 'field' | 'rule' | 'api' | 'state' | 'question' | 'flow';
export type ReverseConfidence = 'high' | 'medium' | 'low';
export type ReverseFindingStatus = 'observed' | 'inferred' | 'needs-confirmation';

export interface ReverseEvidence {
  id: string;
  source: ReverseSource;
  stepIndex?: number;
  kind: ReverseEvidenceKind;
  text: string;
}

export interface ReverseImageRef { focus?: string; full?: string; vector?: string }

export interface ReverseStep {
  index: number;
  action?: string;
  caption: string;
  note?: string;
  pageUrl?: string;
  pageTitle?: string;
  target?: { tag?: string; role?: string; name?: string; selector?: string };
  images: ReverseImageRef;
  apiRecords: unknown[];
  evidences: string[];
}

export interface ReverseFinding {
  id: string;
  section: ReverseFindingSection;
  title: string;
  statement: string;
  evidences: string[];
  confidence: ReverseConfidence;
  status: ReverseFindingStatus;
}

export interface ReverseProject {
  id: string;
  title: string;
  sourceType: 'html' | 'markdown-zip' | 'reverse-json' | 'guide';
  sourceName: string;
  createdAt: number;
  description?: string;
  steps: ReverseStep[];
  findings: ReverseFinding[];
  evidences: ReverseEvidence[];
}
