/** API 采集结果的敏感信息脱敏（默认开启，键名命中即替换值） */

export interface ApiHeader { name: string; value: string }
export interface ApiQueryParam { name: string; value: string }
export interface ApiBodyParam { name: string; value: string; /** 截断标记 */ truncated?: boolean }
export interface ApiPayloadInfo {
  /** 参数名列表（不含值） */
  names: string[];
  /** 参数名 + 值（已脱敏/截断） */
  params: ApiBodyParam[];
  /** 原始内容长度 */
  rawLength: number;
  /** 是否被截断 */
  truncated: boolean;
  /** 解析出的格式 */
  format: 'json' | 'form' | 'text';
}

export interface ApiRecord {
  id: string;
  /** 所属步骤序号（1 起） */
  stepIndex: number;
  method: string;
  url: string;
  /** 去掉 query 的 URL */
  baseUrl: string;
  query: ApiQueryParam[];
  requestHeaders: ApiHeader[];
  requestBody: ApiPayloadInfo | null;
  status?: number;
  statusText?: string;
  responseMime?: string;
  responseBody: ApiPayloadInfo | null;
  /** 采集时间 */
  at: number;
  /** 是否因体积上限被截断 */
  truncated: boolean;
}

export const MASK = '••••••';

/** 默认敏感键名（不区分大小写，命中即脱敏） */
export const SENSITIVE_KEYS = [
  'password', 'passwd', 'pwd', 'pass', 'secret', 'token', 'access_token', 'refresh_token', 'id_token',
  'authorization', 'auth', 'cookie', 'session', 'sessionid', 'jsessionid', 'csrf', 'csrf_token', 'xsrf',
  'apikey', 'api_key', 'private_key', 'signature', 'sign', 'salt', 'credential', 'credentials',
  'idcard', 'id_card', 'idnumber', 'identity', 'bankcard', 'bank_card', 'cardno', 'card_no',
  'phone', 'mobile', 'tel', 'telephone',
  // 账号/API Key 标识、用户输入与模型回答内容
  'accountid', 'accountname', 'apikeyid', 'apikeyname', 'question', 'answer', 'prompt', 'completion', 'messages', 'content', 'text', 'title',
];

/** 默认敏感请求头 */
export const SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'proxy-authorization', 'x-api-key', 'x-auth-token', 'x-csrf-token'];

export interface ScrubOptions {
  /** 是否保留敏感值原样（默认 false） */
  keepSensitive?: boolean;
  /** 响应体最大保留长度（默认 8192） */
  maxBodyLength?: number;
  /** 额外敏感键名 */
  extraKeys?: string[];
}

export function isSensitiveKey(name: string, extra: string[] = []): boolean {
  const n = name.toLowerCase();
  if (SENSITIVE_KEYS.some((k) => n === k || n.includes(k))) return true;
  return extra.some((k) => n === k.toLowerCase() || n.includes(k.toLowerCase()));
}

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.includes(name.toLowerCase());
}

/** 解析 URL 的 query 参数 */
export function parseQuery(url: string): { baseUrl: string; query: ApiQueryParam[] } {
  const qIndex = url.indexOf('?');
  if (qIndex < 0) return { baseUrl: url, query: [] };
  const baseUrl = url.slice(0, qIndex);
  const hashIndex = url.indexOf('#', qIndex);
  const qs = url.slice(qIndex + 1, hashIndex >= 0 ? hashIndex : undefined);
  const query: ApiQueryParam[] = [];
  for (const part of qs.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const name = decodeSafe(eq >= 0 ? part.slice(0, eq) : part);
    const value = decodeSafe(eq >= 0 ? part.slice(eq + 1) : '');
    query.push({ name, value });
  }
  return { baseUrl, query };
}

function decodeSafe(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

/** 生成脱敏后的 URL：敏感 query 参数值替换为掩码 */
export function scrubUrl(url: string, keepSensitive = false): string {
  const qIndex = url.indexOf('?');
  if (qIndex < 0) return url;
  const hashIndex = url.indexOf('#', qIndex);
  const base = url.slice(0, qIndex);
  const qs = url.slice(qIndex + 1, hashIndex >= 0 ? hashIndex : undefined);
  const tail = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const rebuilt = qs.split('&').map((part) => {
    if (!part) return part;
    const eq = part.indexOf('=');
    if (eq < 0) return part;
    const name = decodeSafe(part.slice(0, eq));
    const value = decodeSafe(part.slice(eq + 1));
    return keepSensitive || !isSensitiveKey(name) ? part : `${part.slice(0, eq)}=${encodeURIComponent(MASK)}`;
  }).join('&');
  return `${base}?${rebuilt}${tail}`;
}

/** 解析请求体 / 响应体：JSON / 表单 / 文本 */
export function parseBody(body: string | undefined | null, opts: { maxLength?: number; keepSensitive?: boolean; extraKeys?: string[] } = {}): ApiPayloadInfo | null {
  if (!body) return null;
  const maxLength = opts.maxLength ?? 8192;
  const raw = body;
  let truncated = false;
  let text = raw;
  if (raw.length > maxLength) { text = raw.slice(0, maxLength); truncated = true; }
  const t = text.trim();
  if (!t) return { names: [], params: [], rawLength: raw.length, truncated, format: 'text' };
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const json = JSON.parse(t);
      return { ...flattenJson(json, opts), rawLength: raw.length, truncated, format: 'json' };
    } catch { /* 不是合法 JSON，按文本处理 */ }
  }
  if (t.includes('=') && !t.includes(' ') && /^[^\s&=]+=[^\s&]*(&[^\s&=]+=[^\s&]*)*$/.test(t)) {
    const params: ApiBodyParam[] = [];
    for (const part of t.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const name = decodeSafe(eq >= 0 ? part.slice(0, eq) : part);
      const value = decodeSafe(eq >= 0 ? part.slice(eq + 1) : '');
      params.push({ name, value: opts.keepSensitive || !isSensitiveKey(name, opts.extraKeys) ? value : MASK });
    }
    return { names: params.map((p) => p.name), params, rawLength: raw.length, truncated, format: 'form' };
  }
  return { names: [], params: [{ name: 'body', value: text }], rawLength: raw.length, truncated, format: 'text' };
}

/** 若字符串本身是 JSON（对象/数组），递归脱敏其中的敏感字段后返回；否则原样返回 */
export function scrubNestedJsonString(raw: string, opts: { keepSensitive?: boolean; extraKeys?: string[] } = {}): string {
  if (opts.keepSensitive) return raw;
  const t = raw.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return raw;
  try {
    const parsed = JSON.parse(t);
    const { params } = flattenJson(parsed, opts);
    const obj: Record<string, unknown> = {};
    const simple = new Map(params.map((p) => [p.name, p.value]));
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v && typeof v === 'object') continue;
      obj[k] = simple.get(k) ?? v;
    }
    return JSON.stringify(obj);
  } catch {
    return raw;
  }
}

/** JSON 展开为参数名 + 值（值按敏感规则脱敏） */
export function flattenJson(json: unknown, opts: { keepSensitive?: boolean; extraKeys?: string[] } = {}): Omit<ApiPayloadInfo, 'rawLength' | 'truncated' | 'format'> {
  const params: ApiBodyParam[] = [];
  const names: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) { v.forEach((item, i) => walk(item, path ? `${path}[${i}]` : `[${i}]`)); return; }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        const key = path ? `${path}.${k}` : k;
        names.push(key);
        if (val && typeof val === 'object') { walk(val, key); continue; }
        const raw = val === null ? 'null' : typeof val === 'string' ? val : String(val);
        if (!opts.keepSensitive && !isSensitiveKey(k, opts.extraKeys)) {
          // 值为嵌套 JSON 字符串时，递归脱敏其中的敏感字段
          const nested = scrubNestedJsonString(raw, opts);
          params.push({ name: key, value: nested });
          continue;
        }
        params.push({ name: key, value: opts.keepSensitive || !isSensitiveKey(k, opts.extraKeys) ? raw : MASK });
      }
      return;
    }
    names.push(path);
    params.push({ name: path, value: v === null ? 'null' : String(v) });
  };
  walk(json, '');
  return { names, params };
}

/** 脱敏请求头 */
export function scrubHeaders(headers: Record<string, string> | undefined, keepSensitive = false): ApiHeader[] {
  if (!headers) return [];
  return Object.entries(headers).map(([name, value]) => ({
    name,
    value: keepSensitive || !isSensitiveHeader(name) ? value : MASK,
  }));
}

/** 脱敏 query 参数 */
export function scrubQuery(query: ApiQueryParam[], keepSensitive = false, extraKeys: string[] = []): ApiQueryParam[] {
  return query.map((q) => ({ name: q.name, value: keepSensitive || !isSensitiveKey(q.name, extraKeys) ? q.value : MASK }));
}

/** 统计被脱敏的字段数量（用于导出时提示） */
export function countMasked(record: ApiRecord): number {
  let n = 0;
  for (const q of record.query) if (q.value === MASK) n++;
  for (const h of record.requestHeaders) if (h.value === MASK) n++;
  for (const p of record.requestBody?.params ?? []) if (p.value === MASK) n++;
  for (const p of record.responseBody?.params ?? []) if (p.value === MASK) n++;
  return n;
}

/**
 * 是否把 API 记录绑定到该动作步骤。
 * 滚动与输入文字会触发大量噪声请求（自动补全、搜索建议、懒加载），不记录。
 */
export function shouldAttachApiToStep(action: string): boolean {
  return action !== 'input' && action !== 'scroll';
}
