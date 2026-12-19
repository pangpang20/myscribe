import { getDB } from './db';
import { DEFAULT_REDACT, type RedactSettings } from '@/core/redact';

export interface AppSettings {
  /** 录制时是否记录滚动步骤 */
  recordScroll: boolean;
  /** 是否采集 API 请求信息（需 debugger 权限，录制期间常驻） */
  captureApi: boolean;
  /** 是否保留 API 中的敏感值原样（默认关闭，只在本地自用时可开） */
  keepSensitiveApiValues: boolean;
  /** API 请求/响应体最大保留长度 */
  maxApiBodyLength: number;
  /** 是否启用默认噪声过滤（埋点/心跳/预取/静态资源等） */
  apiFilterDefaultRules: boolean;
  /** 自定义排除关键词（逗号/换行分隔） */
  apiExcludeKeywords: string;
  /** 只记录包含这些关键词的 URL（逗号/换行分隔；空=不限制） */
  apiIncludeKeywords: string;
  /** 截图编码质量 0.5~0.95 */
  screenshotQuality: number;
  /** 输入值自动脱敏规则 */
  redact: RedactSettings;
  /** 额外忽略的元素选择器（逗号分隔，CSS selector） */
  ignoreSelectors: string;
  /** 自动版本：自动快照保留个数与天数 */
  autoVersionMaxCount: number;
  autoVersionMaxDays: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  recordScroll: true,
  captureApi: true,
  keepSensitiveApiValues: false,
  maxApiBodyLength: 8192,
  apiFilterDefaultRules: true,
  apiExcludeKeywords: '',
  apiIncludeKeywords: '',
  screenshotQuality: 0.8,
  redact: { ...DEFAULT_REDACT },
  ignoreSelectors: '',
  autoVersionMaxCount: 30,
  autoVersionMaxDays: 30,
};

const KEY = 'settings';

export async function getSettings(): Promise<AppSettings> {
  const row = await getDB().settings.get(KEY);
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<AppSettings>) ?? {}) };
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const cur = await getSettings();
  const next: AppSettings = { ...cur, ...patch, redact: { ...cur.redact, ...(patch.redact ?? {}) } };
  await getDB().settings.put({ key: KEY, value: next });
  return next;
}
