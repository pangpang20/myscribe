import { getDB } from './db';
import { DEFAULT_REDACT, type RedactSettings } from '@/core/redact';

export interface AppSettings {
  /** 录制时是否记录滚动步骤 */
  recordScroll: boolean;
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
