/** 敏感输入识别与脱敏（纯函数） */

export interface RedactSettings {
  phone: boolean;
  idCard: boolean;
  bankCard: boolean;
}

export const DEFAULT_REDACT: RedactSettings = { phone: true, idCard: true, bankCard: true };

const PATTERNS: { key: keyof RedactSettings; re: RegExp }[] = [
  { key: 'idCard', re: /(?<!\d)\d{17}[\dXx](?!\d)/ },
  { key: 'bankCard', re: /(?<!\d)\d{16,19}(?!\d)/ },
  { key: 'phone', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ },
];

export interface RedactResult { value: string; redacted: boolean; maskRects?: boolean }

/** 输入值匹配到敏感模式时：返回占位串并标记 redacted（导出/步骤文案/DB 中均不出现原值） */
export function redactInput(value: string, cfg: RedactSettings = DEFAULT_REDACT): RedactResult {
  if (!value) return { value, redacted: false };
  for (const { key, re } of PATTERNS) {
    if (cfg[key] && re.test(value)) return { value: '••••••', redacted: true };
  }
  return { value, redacted: false };
}

/** 元素的 autocomplete 是否属于敏感字段 */
export function isSensitiveAutocomplete(ac: string | null | undefined): boolean {
  if (!ac) return false;
  const tokens = ac.toLowerCase().split(/\s+/);
  return tokens.some((t) => ['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc', 'cc-exp'].includes(t));
}

/** 元素天然敏感：password 类型或 autocomplete 命中 */
export function isSensitiveField(inputType: string | undefined, autocomplete: string | null | undefined): boolean {
  return (inputType || '').toLowerCase() === 'password' || isSensitiveAutocomplete(autocomplete);
}

/** 步骤 JSON 里不应残留敏感值：检查并返回命中的字段路径（单测/E2E 自检用） */
export function findSensitiveLeak(json: string, forbidden: string[]): string[] {
  const hits: string[] = [];
  for (const f of forbidden) if (f && json.includes(f)) hits.push(f);
  return hits;
}
