import { describe, it, expect, vi } from 'vitest';
import { MAX_PENDING_REQUESTS, NetworkCollector, PENDING_REQUEST_TTL_MS } from '@/capture/network';

/** 构造一个不依赖 chrome 扩展环境的最小 debugger 模拟，驱动真实事件回调 */
function harness(now: () => number) {
  const log = vi.fn();
  let listener: ((source: any, method: string, params?: object) => void) | null = null;
  const sendCommand = vi.fn(async (_target: unknown, method: string) => {
    if (method === 'Network.getResponseBody') return { body: '{"ok":true}', base64Encoded: false };
    return {};
  });
  vi.stubGlobal('chrome', {
    debugger: {
      attach: vi.fn(async () => undefined),
      detach: vi.fn(async () => undefined),
      sendCommand,
      onEvent: {
        addListener: (fn: typeof listener) => { listener = fn; },
        removeListener: () => { listener = null; },
      },
    },
  });
  const collector = new NetworkCollector({ log }, now);
  const emit = (method: string, params: object, tabId = 1) => listener?.({ tabId }, method, params);
  return { collector, log, emit, sendCommand };
}

async function attach(h: ReturnType<typeof harness>) {
  await h.collector.attach(1);
  // attach 内部等待 150ms 让 Network 域生效，测试用真实短等待即可
  await new Promise((r) => setTimeout(r, 160));
}

describe('NetworkCollector 长会话缓冲区', () => {
  it('正常请求完成后清理 pending 与 bodyFetched', async () => {
    let t = 1000;
    const h = harness(() => t);
    await attach(h);
    h.emit('Network.requestWillBeSent', { requestId: 'r1', request: { url: 'https://a.test/api/users', method: 'GET' } });
    expect(h.collector.bufferSizes.pending).toBe(1);
    h.emit('Network.responseReceived', { requestId: 'r1', response: { status: 200, mimeType: 'application/json' } });
    await vi.waitFor(() => expect(h.collector.bufferSizes.pending).toBe(0));
    expect(h.collector.bufferSizes.bodyFetched).toBe(0);
    expect(h.collector.getRecords()).toHaveLength(1);
    expect(h.collector.takeRecords()).toHaveLength(1);
    expect(h.collector.bufferSizes.records).toBe(0);
    vi.unstubAllGlobals();
  });

  it('超时挂起请求被自动清理，去重标记同步释放', async () => {
    let t = 0;
    const h = harness(() => t);
    await attach(h);
    t = 1000;
    h.emit('Network.requestWillBeSent', { requestId: 'stale', request: { url: 'https://a.test/api/x', method: 'GET' } });
    h.emit('Network.responseReceived', { requestId: 'stale', response: { status: 200, mimeType: 'application/json' } });
    await vi.waitFor(() => expect(h.collector.bufferSizes.pending).toBe(0));
    // 完成请求的去重标记也已清理，这里重新制造一个被丢弃的挂起请求
    h.emit('Network.requestWillBeSent', { requestId: 'lost', request: { url: 'https://a.test/api/y', method: 'GET' } });
    expect(h.collector.bufferSizes.pending).toBe(1);
    t = 1000 + PENDING_REQUEST_TTL_MS + 1;
    h.emit('Network.requestWillBeSent', { requestId: 'fresh', request: { url: 'https://a.test/api/z', method: 'GET' } });
    expect(h.collector.bufferSizes.pending).toBe(1);
    expect(h.log).toHaveBeenCalledWith('network buffer swept', expect.any(Number), expect.stringContaining('pending=1'), expect.any(String));
    vi.unstubAllGlobals();
  });

  it('大量无响应请求不会无限增长 pending', async () => {
    let t = 1000;
    const h = harness(() => t);
    await attach(h);
    for (let i = 0; i < MAX_PENDING_REQUESTS + 60; i++) {
      h.emit('Network.requestWillBeSent', { requestId: 'r' + i, request: { url: `https://a.test/api/${i}`, method: 'GET' } });
    }
    expect(h.collector.bufferSizes.pending).toBeLessThanOrEqual(MAX_PENDING_REQUESTS);
    expect(h.collector.bufferSizes.bodyFetched).toBeLessThanOrEqual(MAX_PENDING_REQUESTS * 2);
    expect(h.collector.getRecords()).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('loadingFailed 与噪声响应也释放去重标记', async () => {
    let t = 1000;
    const h = harness(() => t);
    await attach(h);
    h.emit('Network.requestWillBeSent', { requestId: 'a', request: { url: 'https://a.test/api/a', method: 'GET' } });
    h.emit('Network.loadingFailed', { requestId: 'a' });
    expect(h.collector.bufferSizes.pending).toBe(0);
    expect(h.collector.bufferSizes.bodyFetched).toBe(0);
    h.emit('Network.requestWillBeSent', { requestId: 'b', request: { url: 'https://a.test/api/b', method: 'GET' } });
    h.emit('Network.responseReceived', { requestId: 'b', response: { status: 200, mimeType: 'image/png' } });
    expect(h.collector.bufferSizes.pending).toBe(0);
    expect(h.collector.bufferSizes.bodyFetched).toBe(0);
    vi.unstubAllGlobals();
  });

  it('detach 后全部缓冲区清空', async () => {
    const h = harness(() => 1000);
    await attach(h);
    h.emit('Network.requestWillBeSent', { requestId: 'x', request: { url: 'https://a.test/api/x', method: 'GET' } });
    await h.collector.detach();
    expect(h.collector.bufferSizes).toEqual({ pending: 0, bodyFetched: 0, records: 0 });
    vi.unstubAllGlobals();
  });
});
