/** MyScribe 核心数据模型（全部为可结构化克隆/可 JSON 序列化的纯数据） */
import type { ApiRecord } from './api-scrub';

export type ID = string;
export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export type ActionType = 'click' | 'input' | 'select' | 'toggle' | 'key' | 'scroll' | 'navigate' | 'manual';

/** 受限富文本文档：只允许以下节点，渲染/导出均按白名单处理，杜绝脚本注入 */
export type Span =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i' | 'u' | 'code'; c: Span[] }
  | { t: 'a'; href: string; c: Span[] };
export type Block = { kind: 'p' | 'h3'; spans: Span[] } | { kind: 'ul' | 'ol'; items: Span[][] };
export interface TextNode { type: 'doc'; blocks: Block[] }

export type Annotation =
  | { id: ID; type: 'blur'; rect: Rect; strength: 1 | 2 | 3 }
  | { id: ID; type: 'mosaic'; rect: Rect; cell: 8 | 16 | 24 }
  | { id: ID; type: 'rect'; rect: Rect; color: string; width: number }
  | { id: ID; type: 'spotlight'; rect: Rect; opacity: number }
  | { id: ID; type: 'arrow'; from: Pt; to: Pt; color: string; shape?: ArrowShape; strokeWidth?: number }
  | { id: ID; type: 'text'; at: Pt; text: string; color: string; fontSize: number; bg?: string; fontFamily?: string; fontWeight?: 'normal' | 'bold'; align?: 'left' | 'center' }
  | { id: ID; type: 'click'; at: Pt; radius: number; color: string };
export type AnnotationType = Annotation['type'];
/** 箭头形状：arrow=尖头，dot=圆点，square=方块，none=纯线 */
export type ArrowShape = 'arrow' | 'dot' | 'square' | 'none';

export interface StepTarget {
  selector: string;
  selectorKind: 'testid' | 'id' | 'name' | 'role-text' | 'css-path';
  tag: string;
  role?: string;
  name?: string;
  /** 原图像素坐标（CSS 坐标 × dpr，相对视口左上角，已含 iframe 偏移） */
  rect: Rect;
}

export interface StepMeta {
  inputType?: string;
  /** 输入会话 id：同一 focus 会话内的连续输入合并为最终状态 */
  inputSession?: number;
  redacted?: boolean;
  keyCombo?: string;
  scrollDir?: 'up' | 'down' | 'top' | 'bottom';
  toggled?: 'on' | 'off' | 'unknown';
  captureLagMs?: number;
}

export interface Step {
  id: ID;
  action: ActionType;
  createdAt: number;
  caption: TextNode;
  note?: string;
  page: { url: string; title: string };
  target?: StepTarget;
  meta: StepMeta;
  /** image 为 null 表示无截图（占位步骤） */
  image: { blobId: string; width: number; height: number } | null;
  /** crop = 默认聚焦裁剪窗口（原图像素坐标）；zoomLevel ∈ [1,3]，以 crop 中心为锚再放大 */
  view: { crop: Rect; zoomLevel: number };
  annotations: Annotation[];
  /** 该步骤期间捕获的 API 请求信息（已脱敏） */
  apiRecords?: ApiRecord[];
  status?: 'needs-review';
}

export interface GuideTheme {
  accentColor: string;
  logoBlobId?: string;
  coverBlobId?: string;
  showNumbers: boolean;
  showFooter: boolean;
}

export interface Guide {
  id: ID;
  schemaVersion: 1;
  title: string;
  description: string;
  author: string;
  createdAt: number;
  updatedAt: number;
  /** 文件夹；null=未分类 */
  folderId: ID | null;
  favorite: boolean;
  /** 软删除时间；null 或未定义为正常 */
  deletedAt: number | null;
  theme: GuideTheme;
  steps: Step[];
  versionSeq: number;
}

export interface Folder { id: ID; name: string; order: number; createdAt: number }

/** 「Add to Page」：把多篇指南编成一个合集页 */
export interface GuidePage {
  id: ID;
  title: string;
  description: string;
  guideIds: ID[];
  createdAt: number;
  updatedAt: number;
}

export type VersionReason = 'auto' | 'manual' | 'pre-restore' | 'restore';
export interface Version {
  id: ID;
  guideId: ID;
  seq: number;
  createdAt: number;
  reason: VersionReason;
  label?: string;
  /** 纯 JSON 快照，仅引用 blobId，不复制图片二进制 */
  snapshot: Guide;
}

export interface BlobRecord {
  /** sha256 hex（内容寻址，天然去重） */
  id: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  blob: Blob;
  createdAt: number;
}

export interface RecordingSession {
  sessionId: ID;
  guideId: ID;
  active: boolean;
  paused: boolean;
  windowId: number;
  tabId: number;
  startedAt: number;
  lastSeq: number;
  stepCount: number;
}

export interface ExportOptions {
  /** 是否含备注 */
  includeNotes: boolean;
  /** 是否在每个步骤图片上烘焙序号徽标 */
  showNumbers: boolean;
  /** 是否含封面 */
  includeCover: boolean;
  /** 图片导出质量 0.6~0.95（仅在关闭 preserveOriginalImages 时用于 WebP 压缩） */
  imageQuality: number;
  /** HTML 导出保留原图 PNG（不二次有损压缩；默认 true） */
  preserveOriginalImages?: boolean;
  /** 日志/文件名时间 */
  now?: number;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  includeNotes: true,
  showNumbers: false,
  includeCover: true,
  imageQuality: 0.85,
  preserveOriginalImages: true,
};
