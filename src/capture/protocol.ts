import type { ActionDraft } from '@/core/describe';
import type { RecordingSession } from '@/core/types';

/** 内容脚本 → 后台：采集到的一次动作 */
export interface ActionMessage {
  type: 'MYS:ACTION';
  draft: ActionDraft;
  /** 目标元素 CSS 框（相对顶层视口） */
  rect?: { x: number; y: number; w: number; h: number };
  /** 点击中心点 CSS 坐标（相对顶层视口），用于烘焙点击圈 */
  point?: { x: number; y: number };
  targetMeta?: { selector: string; selectorKind: string; tag: string; role?: string; name?: string };
  /** 后台注入时用于检测重复安装（同一帧只安装一次） */
  frame?: 'top' | 'child';
  dpr?: number;
  viewport?: { w: number; h: number };
  url: string;
  title: string;
}

/** 后台 → 内容脚本：录制状态 */
export interface SessionPush { type: 'MYS:SESSION'; active: boolean; paused: boolean; guideId?: string; replaceStep?: { index: number } }

/** 后台/页面 → 运行时广播 */
export interface StatePush { type: 'MYS:STATE'; session: RecordingSession | null; lastStep?: { index: number; caption: string; at: number }; error?: string }
export interface ToastPush { type: 'MYS:TOAST'; text: string; level?: 'info' | 'error' }

export type BgRequest =
  | { type: 'MYS:PDF_EXPORT'; tabId: number; fileName?: string }
  | { type: 'MYS:PRINT_TO_PDF'; tabId?: number; guideId?: string }
  | { type: 'MYS:START'; windowId?: number; tabId?: number; title?: string; url?: string }
  | { type: 'MYS:PAUSE' } | { type: 'MYS:RESUME' } | { type: 'MYS:STOP'; openEditor?: boolean }
  | { type: 'MYS:UNDO' } | { type: 'MYS:STATE?' }
  | { type: 'MYS:SET_ARMED_REPLACE'; index: number | null }
  | { type: 'MYS:OPEN_EDITOR'; guideId?: string }
  | { type: 'MYS:OPEN_LIBRARY' }
  /** 打开某一步骤的原页面，等待用户复现后重新截图替换 */
  | { type: 'MYS:ARM_REPLACE'; guideId: string; index: number }
  /** 侧边栏触发：抓取当前标签页并替换指定步骤的截图 */
  | { type: 'MYS:REPLACE_STEP_SCREENSHOT'; guideId: string; index: number; tabId?: number };

export type BgResponse = { ok: boolean; session?: RecordingSession | null; guideId?: string; error?: string; replaced?: boolean; base64?: string };

export type ContentRequest =
  | { type: 'MYS:REPLACE_NEXT'; index: number }
  | { type: 'MYS:GET_STATE' };

export const CONTENT_SCRIPT_ID = 'myscribe-recorder';

export function isExtensionPage(url: string): boolean {
  return url.startsWith('chrome-extension://') || url.startsWith('chrome://') || url.startsWith('edge://') || url.startsWith('about:') || url.startsWith('chrome-search://') || url.startsWith('devtools://');
}
