import { describe, it, expect } from 'vitest';
import { clamp, computeFocusRect, effectiveViewRect, normalizeRect, rectToCanvas, toImageRect, unionRects, rectsIntersect, imgToCanvas } from '@/core/geometry';
import { describeAction, type ActionDraft } from '@/core/describe';
import { redactInput, isSensitiveField, findSensitiveLeak } from '@/core/redact';
import { coerceTextNode, textNodeFromString, textNodeToPlain, escapeHtml } from '@/core/text';

describe('geometry', () => {
  it('clamp 边界', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
  it('effectiveViewRect 以 crop 中心为锚缩放并夹取', () => {
    const v = effectiveViewRect(1000, 800, { x: 100, y: 100, w: 400, h: 200 }, 2);
    expect(v.w).toBe(200); expect(v.h).toBe(100);
    expect(v.x + v.w / 2).toBe(300); expect(v.y + v.h / 2).toBe(200);
  });
  it('zoom=1 返回基准 crop；边缘锚点被夹取在图像内', () => {
    expect(effectiveViewRect(1000, 800, { x: 100, y: 100, w: 400, h: 200 }, 1)).toEqual({ x: 100, y: 100, w: 400, h: 200 });
    const edge = effectiveViewRect(1000, 800, { x: 0, y: 0, w: 200, h: 100 }, 3);
    expect(edge.x).toBeGreaterThanOrEqual(0);
    const tiny = effectiveViewRect(1000, 800, { x: 900, y: 700, w: 40, h: 40 }, 3);
    expect(tiny.x + tiny.w).toBeLessThanOrEqual(1000);
    expect(tiny.y + tiny.h).toBeLessThanOrEqual(800);
    expect(tiny.w).toBeGreaterThanOrEqual(4);
  });
  it('zoom 超出 [1,3] 被限制', () => {
    expect(effectiveViewRect(1000, 800, { x: 0, y: 0, w: 900, h: 600 }, 99).w).toBe(300);
  });
  it('computeFocusRect 外扩并保证最小/最大尺寸且不越界', () => {
    const r = computeFocusRect(1440, 900, { x: 600, y: 300, w: 100, h: 40 }, 160);
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(1440); expect(r.y + r.h).toBeLessThanOrEqual(900);
    expect(r.w).toBeGreaterThanOrEqual(420);
    const big = computeFocusRect(1440, 900, { x: 10, y: 10, w: 1400, h: 880 }, 160);
    expect(big.w).toBeLessThanOrEqual(1440 * 0.92 + 1); expect(big.h).toBeLessThanOrEqual(900 * 0.92 + 1);
    const corner = computeFocusRect(800, 600, { x: 780, y: 580, w: 20, h: 20 }, 100);
    expect(corner.x + corner.w).toBeLessThanOrEqual(800); expect(corner.y + corner.h).toBeLessThanOrEqual(600);
  });
  it('toImageRect 按截图缩放比例换算并夹取', () => {
    const r = toImageRect({ x: 100, y: 50, w: 30, h: 20 }, 1, 2880, 1800, 1440, 900);
    expect(r).toEqual({ x: 200, y: 100, w: 60, h: 40 });
    const clamped = toImageRect({ x: 1400, y: 890, w: 100, h: 50 }, 1, 1440, 900, 1440, 900);
    expect(clamped.x + clamped.w).toBeLessThanOrEqual(1440);
    const zero = toImageRect({ x: 10, y: 10, w: 0, h: 0 }, 2, 100, 100, 100, 100);
    expect(zero.w).toBe(2); expect(zero.h).toBe(2);
  });
  it('canvas 坐标变换', () => {
    const view = { x: 100, y: 50, w: 300, h: 200 };
    expect(imgToCanvas({ x: 150, y: 75 }, view, 0.5)).toEqual({ x: 25, y: 12.5 });
    expect(rectToCanvas({ x: 100, y: 50, w: 100, h: 40 }, view, 0.5)).toEqual({ x: 0, y: 0, w: 50, h: 20 });
  });
  it('normalizeRect / unionRects / rectsIntersect', () => {
    expect(normalizeRect({ x: 10, y: 20 }, { x: 2, y: 5 })).toEqual({ x: 2, y: 5, w: 8, h: 15 });
    expect(unionRects([{ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }])).toEqual({ x: 0, y: 0, w: 15, h: 15 });
    expect(unionRects([])).toBeNull();
    expect(rectsIntersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
    expect(rectsIntersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
  });
});

describe('describeAction 文案规则引擎', () => {
  const plain = (d: ActionDraft) => describeAction(d).plain;
  it('点击类', () => {
    expect(plain({ kind: 'click', info: { kind: 'link', tag: 'a', name: '能力' } })).toBe('点击「能力」链接');
    expect(plain({ kind: 'click', info: { kind: 'button', tag: 'button', name: '保存' } })).toBe('点击「保存」按钮');
    expect(plain({ kind: 'dblclick', info: { kind: 'button', tag: 'button', name: '编辑' } })).toBe('双击「编辑」按钮');
    expect(plain({ kind: 'click', info: { kind: 'tab', tag: 'div', name: '概览' } })).toBe('点击「概览」选项卡');
    expect(plain({ kind: 'click', info: { kind: 'menuitem', tag: 'li', name: '系统设置' } })).toBe('点击「系统设置」菜单项');
    expect(plain({ kind: 'click', info: { kind: 'option', tag: 'li', name: '导出 PDF' } })).toBe('点击「导出 PDF」选项');
    expect(plain({ kind: 'click', info: { kind: 'text', tag: 'span', name: '创建用户' } })).toBe('点击「创建用户」');
    expect(plain({ kind: 'click', info: { kind: 'combobox', tag: 'div', name: '城市' } })).toBe('展开「城市」下拉框');
  });
  it('点击兜底：无信息/无名称给出坐标与低置信度', () => {
    const r = describeAction({ kind: 'click', info: { kind: 'unknown', tag: 'canvas', point: { x: 12.4, y: 30.6 } } });
    expect(r.plain).toBe('点击页面区域（约 12, 31）');
    expect(r.confidence).toBe('low');
    expect(describeAction({ kind: 'click' }).plain).toBe('点击页面区域');
  });
  it('名称截断 40 字并归一空白', () => {
    const long = '  a   b  ' + 'x'.repeat(80);
    const r = plain({ kind: 'click', info: { kind: 'button', tag: 'button', name: long } });
    expect(r).toBe('点击「a b ' + 'x'.repeat(36) + '…」按钮');
  });
  it('勾选/取消勾选', () => {
    expect(plain({ kind: 'toggle', info: { kind: 'checkbox', tag: 'input', name: '启用通知', checked: true } })).toBe('勾选「启用通知」');
    expect(plain({ kind: 'toggle', info: { kind: 'checkbox', tag: 'input', name: '启用通知', checked: false } })).toBe('取消勾选「启用通知」');
    expect(plain({ kind: 'toggle', info: { kind: 'radio', tag: 'input', name: '全部' } })).toBe('勾选「全部」');
    expect(plain({ kind: 'toggle', info: { kind: 'switch', tag: 'div', checked: false } })).toBe('取消勾选「选项」');
    expect(plain({ kind: 'click', info: { kind: 'checkbox', tag: 'input', name: '启用通知', checked: false } })).toBe('取消勾选「启用通知」');
  });
  it('文本框输入 / 清空 / 未输入 / 密码脱敏', () => {
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '用户名' }, value: '张三' })).toBe('在「用户名」中输入「张三」');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '用户名' }, value: '', hadPreviousValue: true })).toBe('清空「用户名」');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '用户名' }, value: '' })).toBe('在「用户名」中未输入内容');
    const pw = describeAction({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '密码', inputType: 'password' }, value: 'secret' });
    expect(pw.plain).toBe('在「密码」中输入密码');
    expect(pw.redacted).toBe(true);
    expect(JSON.stringify(pw)).not.toContain('secret');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', inputType: 'password', name: '密码' }, hasValue: false, hadPreviousValue: true })).toBe('清空「密码」');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', inputType: 'password', name: '密码' }, hasValue: true })).toBe('在「密码」中输入密码');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '备注' }, value: 'y'.repeat(100) })).toBe('在「备注」中输入「' + 'y'.repeat(60) + '…」');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '手机号', redacted: true }, value: '••••••' })).toBe('在「手机号」中输入内容（已脱敏）');
    expect(plain({ kind: 'input', info: { kind: 'textbox', tag: 'input', name: '手机号', redacted: true }, value: '', hadPreviousValue: true })).toBe('清空「手机号」');
  });
  it('下拉选择', () => {
    expect(plain({ kind: 'select', info: { kind: 'combobox', tag: 'select', name: '城市', selectedText: '杭州' } })).toBe('在「城市」下拉框中选择「杭州」');
    expect(plain({ kind: 'select', info: { kind: 'combobox', tag: 'select', selectedText: '' } })).toBe('在「下拉框」下拉框中选择「（空）」');
  });
  it('按键与组合键', () => {
    expect(plain({ kind: 'key', key: 'Enter' })).toBe('按下 Enter 键');
    expect(plain({ kind: 'key', key: 'Tab' })).toBe('按下 Tab 键');
    expect(plain({ kind: 'key', key: 'Escape' })).toBe('按下 Esc 键');
    expect(plain({ kind: 'key', key: 'Delete' })).toBe('按下 Delete');
    expect(plain({ kind: 'key', combo: 'Ctrl+S' })).toBe('按下 Ctrl+S');
  });
  it('滚动与跳转', () => {
    expect(plain({ kind: 'scroll', scrollDir: 'down' })).toBe('向下滚动页面');
    expect(plain({ kind: 'scroll', scrollDir: 'up' })).toBe('向上滚动页面');
    expect(plain({ kind: 'scroll', scrollDir: 'top' })).toBe('滚动到页面顶部');
    expect(plain({ kind: 'scroll', scrollDir: 'bottom' })).toBe('滚动到页面底部');
    expect(plain({ kind: 'navigate', pageTitle: '数据资源管理' })).toBe('跳转到「数据资源管理」页面');
    expect(plain({ kind: 'navigate' })).toBe('跳转到新页面');
  });
  it('手动步骤与 caption 往返', () => {
    const m = describeAction({ kind: 'manual' });
    expect(m.plain).toBe('（手动步骤，请输入说明）');
    expect(m.action).toBe('manual');
    const r = describeAction({ kind: 'click', info: { kind: 'button', tag: 'button', name: '保存' } });
    expect(r.caption.type).toBe('doc');
    expect(textNodeToPlain(r.caption)).toBe(r.plain);
  });
});

describe('redact 脱敏', () => {
  it('手机号/身份证/银行卡输入被替换为占位串', () => {
    expect(redactInput('13812345678')).toEqual({ value: '••••••', redacted: true });
    expect(redactInput('33010219900101123X').redacted).toBe(true);
    expect(redactInput('6222020200112233445').redacted).toBe(true);
    expect(redactInput('6222020200112233').redacted).toBe(true);
  });
  it('普通文本不误伤', () => {
    expect(redactInput('张三')).toEqual({ value: '张三', redacted: false });
    expect(redactInput('1381234567').redacted).toBe(false);
    expect(redactInput('213812345678').redacted).toBe(false);
    expect(redactInput('')).toEqual({ value: '', redacted: false });
  });
  it('规则可关闭', () => {
    expect(redactInput('13812345678', { phone: false, idCard: true, bankCard: true }).redacted).toBe(false);
  });
  it('敏感字段识别', () => {
    expect(isSensitiveField('password', undefined)).toBe(true);
    expect(isSensitiveField('text', 'current-password')).toBe(true);
    expect(isSensitiveField('text', 'cc-number')).toBe(true);
    expect(isSensitiveField('text', 'one-time-code')).toBe(true);
    expect(isSensitiveField('text', 'username')).toBe(false);
    expect(isSensitiveField('email', null)).toBe(false);
  });
  it('findSensitiveLeak 在 JSON 中检出明文', () => {
    expect(findSensitiveLeak('{"a":"secret123"}', ['secret123', 'nope'])).toEqual(['secret123']);
  });
});

describe('text AST', () => {
  it('字符串转 AST 与纯文本往返', () => {
    const n = textNodeFromString('第一行\n第二行');
    expect(n.blocks).toHaveLength(2);
    expect(textNodeToPlain(n)).toBe('第一行\n第二行');
    expect(textNodeFromString('')).toEqual({ type: 'doc', blocks: [{ kind: 'p', spans: [] }] });
  });
  it('coerceTextNode 丢弃未知节点与非 http(s) 链接', () => {
    const n = coerceTextNode({ type: 'doc', blocks: [
      { kind: 'p', spans: [{ t: 'script', v: 'alert(1)' }, { t: 'a', href: 'javascript:alert(1)', c: [{ t: 'text', v: 'x' }] }, { t: 'a', href: 'https://a.com', c: [{ t: 'text', v: 'ok' }] }] },
      { kind: 'evil', spans: [] },
    ] });
    expect(n.blocks).toHaveLength(1);
    expect(JSON.stringify(n)).not.toContain('alert');
    expect(JSON.stringify(n)).not.toContain('javascript:');
    expect(textNodeToPlain(n)).toBe('ok');
  });
  it('coerceTextNode 对非法输入返回空段落', () => {
    expect(coerceTextNode(null)).toEqual({ type: 'doc', blocks: [{ kind: 'p', spans: [] }] });
    expect(coerceTextNode({ type: 'x' }).blocks).toHaveLength(1);
  });
  it('escapeHtml', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});
