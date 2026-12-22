import { newId } from '@/core/ids';
import {
  parseBody, parseQuery, scrubHeaders, scrubQuery, scrubUrl,
  type ApiRecord, type ApiPayloadInfo,
} from '@/core/api-scrub';
import { isNoiseRequest } from '@/core/api-noise';

export interface NetworkCollectorOptions {
  /** 是否保留敏感值原样 */
  keepSensitive?: boolean;
  /** 响应体最大保留长度 */
  maxBodyLength?: number;
  /** 只采集包含该子串的 URL（为空则采集全部） */
  urlFilter?: string;
  /** 是否忽略静态资源（默认忽略） */
  ignoreStatic?: boolean;
  /** 是否启用默认噪声过滤 */
  defaultRules?: boolean;
  /** 用户自定义排除关键词 */
  excludeKeywords?: string;
  /** 只记录包含这些关键词的 URL */
  includeKeywords?: string;
  /** 当前步骤序号 */
  getStepIndex?: () => number;
  log?: (...a: unknown[]) => void;
}

/** 长录制会话下未终结请求与去重集合的上限（防止 CDP 事件丢失导致无限增长） */
export const MAX_PENDING_REQUESTS = 256;
export const PENDING_REQUEST_TTL_MS = 30_000;

interface PendingRequest {
  requestId: string;
  tabId?: number;
  method: string;
  url: string;
  postData?: string;
  headers?: Record<string, string>;
  at: number;
}

/**
 * 基于 chrome.debugger 的 CDP Network 采集器。
 * 录制期间常驻 attach 到各网页标签，收集请求方法 / URL / 参数 / 请求体 / 响应体，绑定到对应步骤。
 */
export class NetworkCollector {
  private attached = false;
  /** 已附加的标签页：tabId → debuggee */
  private targets = new Map<number, chrome.debugger.Debuggee>();
  private pending = new Map<string, PendingRequest>();
  private records: ApiRecord[] = [];
  private listener: ((source: chrome.debugger.DebuggerSession, method: string, params?: object) => void) | null = null;
  /** 已抓过 body 的 requestId，避免重复 */
  private bodyFetched = new Set<string>();
  /** 当前事件所属标签页 */
  private currentTabId?: number;
  /** 时间源（测试可注入） */
  private now: () => number;

  constructor(private opts: NetworkCollectorOptions = {}, now: () => number = () => Date.now()) {
    this.now = now;
  }

  get isAttached(): boolean { return this.attached; }
  getRecords(): ApiRecord[] { return this.records; }
  /** 已附加的标签页 id 列表 */
  attachedTabs(): number[] { return [...this.targets.keys()]; }

  /** 附加到标签页并开启 Network 域（可对多个标签分别调用） */
  async attach(tabId: number): Promise<boolean> {
    if (this.targets.has(tabId)) return true;
    const target = { tabId };
    try {
      await chrome.debugger.attach(target, '1.3');
    } catch (e) {
      this.opts.log?.('network attach failed', String(e));
      return false;
    }
    this.targets.set(tabId, target);
    this.attached = true;
    if (!this.listener) {
      this.listener = (source, method, params) => {
        // 只处理已附加标签页的事件
        if (source.tabId !== undefined && !this.targets.has(source.tabId)) return;
        this.currentTabId = source.tabId;
        void this.onEvent(method, params as any);
      };
      chrome.debugger.onEvent.addListener(this.listener);
    }
    try {
      await chrome.debugger.sendCommand(target, 'Network.enable', {});
      await chrome.debugger.sendCommand(target, 'Network.setCacheDisabled', { cacheDisabled: true }).catch(() => undefined);
      // 等待 Network 域生效，避免首个请求漏采
      await new Promise((r) => setTimeout(r, 150));
    } catch (e) {
      this.opts.log?.('network enable failed', String(e));
    }
    this.opts.log?.('network collector attached', tabId);
    return true;
  }

  /** 分离并停止采集 */
  async detach(): Promise<void> {
    if (this.listener) { chrome.debugger.onEvent.removeListener(this.listener); this.listener = null; }
    for (const target of this.targets.values()) {
      try { await chrome.debugger.detach(target); } catch { /* 已断开 */ }
    }
    this.targets.clear();
    this.attached = false;
    this.pending.clear();
    this.bodyFetched.clear();
  }

  /** 取走并清空已采集的记录 */
  takeRecords(): ApiRecord[] {
    const out = this.records;
    this.records = [];
    return out;
  }

  /** 测试/诊断用：当前挂起请求数与去重集合大小 */
  get bufferSizes(): { pending: number; bodyFetched: number; records: number } {
    return { pending: this.pending.size, bodyFetched: this.bodyFetched.size, records: this.records.length };
  }

  /**
   * 清理超时/超量的挂起请求，并同步清掉去重标记。
   * 每个新请求到达时调用一次，无定时器、不依赖浏览器事件保证。
   */
  private sweepPending(): void {
    const t = this.now();
    let swept = 0;
    for (const [id, rec] of this.pending) {
      if (t - rec.at > PENDING_REQUEST_TTL_MS) {
        this.pending.delete(id);
        this.bodyFetched.delete(id);
        swept++;
      }
    }
    while (this.pending.size > MAX_PENDING_REQUESTS) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
      this.bodyFetched.delete(oldest);
      swept++;
    }
    // 去重集合不应超过仍可能存活的请求数 + 一个窗口余量
    while (this.bodyFetched.size > MAX_PENDING_REQUESTS * 2) {
      const oldest = this.bodyFetched.values().next().value;
      if (oldest === undefined) break;
      this.bodyFetched.delete(oldest);
      swept++;
    }
    if (swept) this.opts.log?.('network buffer swept', swept, 'pending=' + this.pending.size, 'bodyFetched=' + this.bodyFetched.size);
  }

  private shouldIgnore(url: string, mime?: string, method?: string): boolean {
    if (url.startsWith('chrome-extension://') || url.startsWith('devtools://') || url.startsWith('chrome://')) return true;
    const filter = this.opts.urlFilter?.trim();
    if (filter && !url.includes(filter)) return true;
    return isNoiseRequest({
      url, mime, method,
      options: {
        defaultRules: this.opts.defaultRules,
        ignoreStatic: this.opts.ignoreStatic,
        excludeKeywords: this.opts.excludeKeywords,
        includeKeywords: this.opts.includeKeywords,
      },
    });
  }


  private async onEvent(method: string, params: any): Promise<void> {
    if (method === 'Network.requestWillBeSent') {
      const req = params.request ?? {};
      const url = String(req.url ?? '');
      if (!url || this.shouldIgnore(url, undefined, String(req.method ?? 'GET'))) return;
      this.pending.set(params.requestId, {
        requestId: params.requestId,
        tabId: this.currentTabId,
        method: String(req.method ?? 'GET'),
        url,
        postData: typeof req.postData === 'string' ? req.postData : undefined,
        headers: req.headers,
        at: this.now(),
      });
      // 插入后再清理：保证新请求本身也参与 TTL / 超量判定
      this.sweepPending();
      return;
    }
    if (method === 'Network.responseReceived') {
      const rec = this.pending.get(params.requestId);
      if (!rec) return;
      const resp = params.response ?? {};
      if (this.shouldIgnore(rec.url, resp.mimeType, rec.method)) { this.pending.delete(params.requestId); this.bodyFetched.delete(params.requestId); return; }
      let responseBody: ApiPayloadInfo | null = null;
      try {
        if (!this.bodyFetched.has(params.requestId)) {
          this.bodyFetched.add(params.requestId);
          const target = rec.tabId !== undefined ? this.targets.get(rec.tabId) : undefined;
          if (target) {
            const body = await chrome.debugger.sendCommand(target, 'Network.getResponseBody', { requestId: rec.requestId }) as { body?: string; base64Encoded?: boolean };
            const text = body?.base64Encoded ? safeDecodeBase64(body.body ?? '') : (body?.body ?? '');
            responseBody = parseBody(text, { maxLength: this.opts.maxBodyLength, keepSensitive: this.opts.keepSensitive });
          }
        }
      } catch (e) {
        this.opts.log?.('get response body failed', String(e));
        responseBody = null;
      }
      const { baseUrl, query } = parseQuery(rec.url);
      const keep = !!this.opts.keepSensitive;
      const requestBody = parseBody(rec.postData, { maxLength: this.opts.maxBodyLength, keepSensitive: keep });
      const record: ApiRecord = {
        id: newId(),
        stepIndex: this.opts.getStepIndex?.() ?? 1,
        method: rec.method,
        // 存储层即脱敏：URL 中的敏感 query 值也不落库
        url: scrubUrl(rec.url, keep),
        baseUrl: scrubUrl(baseUrl, keep),
        query: scrubQuery(query, keep),
        requestHeaders: scrubHeaders(rec.headers, keep),
        requestBody,
        status: resp.status,
        statusText: resp.statusText,
        responseMime: resp.mimeType,
        responseBody,
        at: rec.at,
        truncated: !!(requestBody?.truncated || responseBody?.truncated),
      };
      this.records.push(record);
      this.pending.delete(params.requestId);
      this.bodyFetched.delete(params.requestId);
      return;
    }
    if (method === 'Network.loadingFailed') {
      this.pending.delete(params.requestId);
      this.bodyFetched.delete(params.requestId);
    }
  }
}

function safeDecodeBase64(s: string): string {
  try {
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch { return ''; }
}
