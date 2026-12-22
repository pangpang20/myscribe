import { describe, it, expect } from 'vitest';
import {
  MASK, countMasked, flattenJson, isSensitiveKey, parseBody, parseQuery, scrubHeaders, scrubQuery, scrubUrl, shouldAttachApiToStep,
} from '@/core/api-scrub';
import { renderApiHtml, renderApiMarkdown, renderApiText, toEntries } from '@/export/api-block';
import type { ApiRecord } from '@/core/api-scrub';

describe('敏感键名识别', () => {
  it('命中常见敏感键', () => {
    for (const k of ['password', 'pwd', 'token', 'accessToken', 'Authorization', 'cookie', 'sessionId', 'idCard', 'bankCard', 'phone', 'mobile', 'accountName', 'apiKeyName', 'question', 'answer', 'prompt', 'messages', 'content', 'title']) {
      expect(isSensitiveKey(k)).toBe(true);
    }
    expect(isSensitiveKey('username')).toBe(false);
    expect(isSensitiveKey('city')).toBe(false);
    expect(isSensitiveKey('page')).toBe(false);
  });
});

describe('query 解析与脱敏', () => {
  it('解析 URL 与 query，并对敏感值脱敏', () => {
    const { baseUrl, query } = parseQuery('https://a.test/api/x?user=zhang&password=secret&page=1');
    expect(baseUrl).toBe('https://a.test/api/x');
    expect(query).toHaveLength(3);
    const scrubbed = scrubQuery(query);
    expect(scrubbed[0]).toEqual({ name: 'user', value: 'zhang' });
    expect(scrubbed[1]).toEqual({ name: 'password', value: MASK });
    expect(scrubbed[2]).toEqual({ name: 'page', value: '1' });
    expect(scrubQuery(query, true)[1].value).toBe('secret');
  });
});

describe('请求体解析', () => {
  it('JSON 展开为参数名与值，敏感值脱敏', () => {
    const info = parseBody(JSON.stringify({ user: 'zhangsan', pwd: 'secret123', nested: { token: 'tk_1', ok: 1 } }));
    expect(info!.format).toBe('json');
    expect(info!.names).toContain('user');
    expect(info!.names).toContain('nested.token');
    const pwd = info!.params.find((p) => p.name === 'pwd')!;
    expect(pwd.value).toBe(MASK);
    const token = info!.params.find((p) => p.name === 'nested.token')!;
    expect(token.value).toBe(MASK);
    const user = info!.params.find((p) => p.name === 'user')!;
    expect(user.value).toBe('zhangsan');
  });
  it('用量统计响应中的账号名、API Key 名与提问内容被脱敏', () => {
    const raw = JSON.stringify({
      total: 147,
      items: [{
        id: 'u_1', source: '/v1/responses', model: 'hy4std', question: 'AI Trio是啥意思，改个合适的名字',
        accountId: 'acct_123', accountName: '陈云亮-02', apiKeyId: 'c286c321', apiKeyName: 'codex',
        promptTokens: 156075, completionTokens: 338, totalTokens: 156413,
      }],
    });
    const info = parseBody(raw)!;
    expect(info.params.find((p) => p.name === 'items[0].question')!.value).toBe(MASK);
    expect(info.params.find((p) => p.name === 'items[0].accountName')!.value).toBe(MASK);
    expect(info.params.find((p) => p.name === 'items[0].apiKeyName')!.value).toBe(MASK);
    expect(info.params.find((p) => p.name === 'items[0].accountId')!.value).toBe(MASK);
    expect(info.params.find((p) => p.name === 'items[0].apiKeyId')!.value).toBe(MASK);
    expect(info.params.find((p) => p.name === 'total')!.value).toBe('147');
  });
  it('表单解析', () => {
    const info = parseBody('user=zhang&password=secret');
    expect(info!.format).toBe('form');
    expect(info!.params.find((p) => p.name === 'password')!.value).toBe(MASK);
  });
  it('超长内容被截断并标记', () => {
    const info = parseBody('x'.repeat(500), { maxLength: 100 });
    expect(info!.truncated).toBe(true);
    expect(info!.rawLength).toBe(500);
  });
  it('空体返回 null', () => {
    expect(parseBody(undefined)).toBeNull();
    expect(parseBody('')).toBeNull();
  });
  it('keepSensitive 保留原值', () => {
    const info = parseBody(JSON.stringify({ pwd: 'secret' }), { keepSensitive: true });
    expect(info!.params[0].value).toBe('secret');
  });
});

describe('请求头脱敏', () => {
  it('authorization/cookie 被脱敏，其它保留', () => {
    const h = scrubHeaders({ Authorization: 'Bearer abc', Cookie: 'sid=1', 'Content-Type': 'application/json' });
    expect(h.find((x) => x.name === 'Authorization')!.value).toBe(MASK);
    expect(h.find((x) => x.name === 'Cookie')!.value).toBe(MASK);
    expect(h.find((x) => x.name === 'Content-Type')!.value).toBe('application/json');
  });
});

describe('API 区块渲染', () => {
  const rec: ApiRecord = {
    id: 'r1', stepIndex: 1, method: 'POST', url: 'https://a.test/api/x?user=zhang&password=secret',
    baseUrl: 'https://a.test/api/x',
    query: [{ name: 'user', value: 'zhang' }, { name: 'password', value: MASK }],
    requestHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    requestBody: { names: ['user', 'pwd'], params: [{ name: 'user', value: 'zhang' }, { name: 'pwd', value: MASK }], rawLength: 30, truncated: false, format: 'json' },
    status: 200, statusText: 'OK', responseMime: 'application/json',
    responseBody: { names: ['ok', 'token'], params: [{ name: 'ok', value: 'true' }, { name: 'token', value: MASK }], rawLength: 20, truncated: false, format: 'json' },
    at: 1, truncated: false,
  };
  it('HTML 区块包含方法、URL、参数与响应', () => {
    const html = renderApiHtml([rec]);
    expect(html).toContain('API 请求信息（1）');
    expect(html).toContain('POST');
    expect(html).toContain('https://a.test/api/x?user=zhang&amp;password=');
    expect(html).toContain('pwd');
    expect(html).toContain('响应');
    expect(html).toContain('200');
    expect(html).not.toContain('secret');
  });
  it('Markdown 区块包含参数', () => {
    const md = renderApiMarkdown([rec]);
    expect(md).toContain('#### API 请求信息（1）');
    expect(md).toContain('`user` = `zhang`');
    expect(md).toContain('**Query 参数**');
    expect(md).toContain('**请求参数**');
    expect(md).not.toContain('secret');
  });
  it('纯文本区块（Word/PDF）包含参数', () => {
    const t = renderApiText([rec]);
    expect(t.title).toBe('API 请求信息（1）');
    expect(t.entries.join('\n')).toContain('POST https://a.test/api/x');
    expect(t.entries.join('\n')).toContain('user = zhang');
    expect(t.entries.join('\n')).not.toContain('secret');
  });
  it('无记录时返回空', () => {
    expect(renderApiHtml([])).toBe('');
    expect(renderApiMarkdown([])).toBe('');
    expect(renderApiText([]).entries).toHaveLength(0);
    expect(toEntries([])).toEqual([]);
  });
  it('统计被脱敏字段数量', () => {
    expect(countMasked(rec)).toBe(3);
  });
});

describe('flattenJson 数组与嵌套', () => {
  it('数组展开为索引路径', () => {
    const r = flattenJson({ list: [{ a: 1 }, { a: 2 }] });
    expect(r.names).toContain('list[0].a');
    expect(r.names).toContain('list[1].a');
  });
});

describe('嵌套 JSON 字符串脱敏', () => {
  it('字符串值本身是 JSON 时递归脱敏', () => {
    const info = parseBody(JSON.stringify({
      ok: true,
      echo: JSON.stringify({ user: 'zhangsan', pwd: 'secret123', token: 'tk_1' }),
    }));
    const echo = info!.params.find((p) => p.name === 'echo')!;
    expect(echo.value).not.toContain('secret123');
    expect(echo.value).not.toContain('tk_1');
    expect(echo.value).toContain('zhangsan');
  });
  it('scrubUrl 脱敏 URL 中的敏感 query 值', () => {
    expect(scrubUrl('https://a.test/x?user=u&password=secret&page=1')).toContain('password=%E2%80%A2');
    expect(scrubUrl('https://a.test/x?user=u&password=secret')).not.toContain('secret');
    expect(scrubUrl('https://a.test/x?user=u&password=secret', true)).toContain('secret');
    expect(scrubUrl('https://a.test/x')).toBe('https://a.test/x');
  });
});

describe('API 绑定动作过滤', () => {
  it('滚动与输入文字不绑定 API 记录', () => {
    expect(shouldAttachApiToStep('input')).toBe(false);
    expect(shouldAttachApiToStep('scroll')).toBe(false);
  });
  it('点击、下拉、勾选、按键、跳转仍绑定 API 记录', () => {
    for (const a of ['click', 'dblclick', 'select', 'toggle', 'key', 'navigate', 'manual']) {
      expect(shouldAttachApiToStep(a)).toBe(true);
    }
  });
});
