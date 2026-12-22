import { describe, it, expect } from 'vitest';
import { DEFAULT_EXCLUDE_PATTERNS, isNoiseRequest, parseKeywords } from '@/core/api-noise';

describe('parseKeywords', () => {
  it('支持逗号和换行分隔，忽略空项与大小写', () => {
    expect(parseKeywords(' /api/, /graphql\nHTTPS://Example.com ')).toEqual(['/api/', '/graphql', 'https://example.com']);
    expect(parseKeywords(undefined)).toEqual([]);
  });
});

describe('默认噪声规则', () => {
  it('埋点 / 监控 / 心跳 / 预取 / 热更新均被过滤', () => {
    const urls = [
      'https://a.test/track', 'https://a.test/analytics/event', 'https://a.test/collect',
      'https://a.test/api/health', 'https://a.test/ping', 'https://a.test/heartbeat',
      'https://a.test/prefetch/data', 'https://a.test/@vite/client',
      'https://www.google-analytics.com/collect', 'https://o123.sentry.io/api/1/store/',
      'https://hm.baidu.com/hm.gif', 'https://cdn.test/app.js.map',
      'http://127.0.0.1:3800/api/usage?from=1&limit=50&offset=0',
      'http://localhost:3800/api/usage',
      'http://127.0.0.1:3800/api/other',
    ];
    for (const url of urls) expect(isNoiseRequest({ url })).toBe(true);
    expect(DEFAULT_EXCLUDE_PATTERNS.length).toBeGreaterThan(10);
  });
  it('OPTIONS 预检被过滤', () => {
    expect(isNoiseRequest({ url: 'https://a.test/api/user', method: 'OPTIONS' })).toBe(true);
  });
  it('静态资源被过滤', () => {
    expect(isNoiseRequest({ url: 'https://a.test/logo.png' })).toBe(true);
    expect(isNoiseRequest({ url: 'https://a.test/x', mime: 'image/png' })).toBe(true);
    expect(isNoiseRequest({ url: 'https://a.test/x', mime: 'font/woff2' })).toBe(true);
  });
  it('业务 API 默认保留', () => {
    expect(isNoiseRequest({ url: 'https://a.test/api/users', method: 'GET' })).toBe(false);
    expect(isNoiseRequest({ url: 'https://a.test/api/orders', method: 'POST' })).toBe(false);
    expect(isNoiseRequest({ url: 'https://a.test/graphql', method: 'POST' })).toBe(false);
  });
  it('默认规则可关闭', () => {
    expect(isNoiseRequest({ url: 'https://a.test/ping', options: { defaultRules: false } })).toBe(false);
  });
});

describe('用户自定义规则', () => {
  it('excludeKeywords：包含关键词即忽略', () => {
    const options = { excludeKeywords: '/internal/, test.local' };
    expect(isNoiseRequest({ url: 'https://a.test/internal/debug', options })).toBe(true);
    expect(isNoiseRequest({ url: 'https://test.local/api/x', options })).toBe(true);
    expect(isNoiseRequest({ url: 'https://a.test/api/users', options })).toBe(false);
  });
  it('includeKeywords：只保留包含关键词的 URL', () => {
    const options = { includeKeywords: '/api/, /graphql' };
    expect(isNoiseRequest({ url: 'https://a.test/api/users', options })).toBe(false);
    expect(isNoiseRequest({ url: 'https://a.test/graphql', options })).toBe(false);
    expect(isNoiseRequest({ url: 'https://a.test/other/x', options })).toBe(true);
  });
  it('include 与 exclude 同时使用：exclude 优先', () => {
    const options = { includeKeywords: '/api/', excludeKeywords: '/api/internal' };
    expect(isNoiseRequest({ url: 'https://a.test/api/users', options })).toBe(false);
    expect(isNoiseRequest({ url: 'https://a.test/api/internal', options })).toBe(true);
  });
});
