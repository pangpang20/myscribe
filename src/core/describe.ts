import type { ActionType, Block, TextNode } from './types';
import { textNodeFromString } from './text';

export type ElementKind = 'link' | 'button' | 'tab' | 'menuitem' | 'option' | 'checkbox' | 'radio' | 'switch' | 'textbox' | 'combobox' | 'text' | 'unknown';

export interface ElementInfo {
  kind: ElementKind;
  tag: string;
  /** 可访问名/可见文本（已截断） */
  name?: string;
  role?: string;
  inputType?: string;
  /** input 的目标值（密码类必须由采集侧传 undefined） */
  value?: string;
  checked?: boolean;
  /** 自定义下拉（role=combobox/option）被选中项文本 */
  selectedText?: string;
  /** 点击坐标（CSS 像素、相对视口） */
  point?: { x: number; y: number };
  redacted?: boolean;
}

export interface ActionDraft {
  kind: 'click' | 'dblclick' | 'input' | 'select' | 'toggle' | 'key' | 'scroll' | 'navigate' | 'manual';
  info?: ElementInfo;
  /** 文本输入当前完整值（密码类为 undefined） */
  value?: string;
  /** 输入框此前是否有已提交的非空内容（用于判断「清空」还是「未输入内容」） */
  hadPreviousValue?: boolean;
  /** 输入会话 id：同一次聚焦（focus→blur/Enter）内的多次输入属于同一会话，只保留最终状态 */
  inputSession?: number;
  /** 是否有内容（密码/脱敏字段不传 value 时用它表示是否输入过内容） */
  hasValue?: boolean;
  key?: string;
  combo?: string;
  scrollDir?: 'up' | 'down' | 'top' | 'bottom';
  url?: string;
  pageTitle?: string;
}

export interface DescribeResult { caption: TextNode; plain: string; confidence: 'high' | 'medium' | 'low'; action: ActionType; redacted?: boolean }

const MAX_NAME = 40;
function cleanName(s: string | undefined): string {
  if (!s) return '';
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > MAX_NAME ? t.slice(0, MAX_NAME) + '…' : t;
}
function q(s: string): string { return '「' + s + '」'; }

function p(...items: (string | Block)[]): TextNode {
  const blocks: Block[] = [];
  for (const it of items) {
    if (typeof it === 'string') blocks.push({ kind: 'p', spans: it ? [{ t: 'text', v: it }] : [] });
    else blocks.push(it);
  }
  if (!blocks.length) blocks.push({ kind: 'p', spans: [] });
  return { type: 'doc', blocks };
}
function li(items: string[]): Block { return { kind: 'ul', items: items.map((s) => [{ t: 'text' as const, v: s }]) }; }

/** 规则引擎：动作 → 中文步骤文案（纯函数，便于表驱动测试） */
export function describeAction(d: ActionDraft): DescribeResult {
  const info = d.info;
  const name = cleanName(info?.name);
  const low = (plain: string, action: ActionType): DescribeResult => ({ caption: textNodeFromString(plain), plain, confidence: 'low', action });

  switch (d.kind) {
    case 'click':
    case 'dblclick': {
      const verbPrefix = d.kind === 'dblclick' ? '双击' : '点击';
      if (!info || info.kind === 'unknown') {
        const pt = info?.point ? `（约 ${Math.round(info.point.x)}, ${Math.round(info.point.y)}）` : '';
        const r = low(`${verbPrefix}页面区域${pt}`, 'click');
        r.caption = p(`点击页面区域${pt}`);
        return r;
      }
      switch (info.kind) {
        case 'link': return { caption: p(`${verbPrefix}${q(name || '链接')}链接`), plain: `${verbPrefix}${q(name || '链接')}链接`, confidence: name ? 'high' : 'medium', action: 'click' };
        case 'button': return { caption: p(`${verbPrefix}${q(name || '按钮')}按钮`), plain: `${verbPrefix}${q(name || '按钮')}按钮`, confidence: name ? 'high' : 'medium', action: 'click' };
        case 'tab': return { caption: p(`${verbPrefix}${q(name)}选项卡`), plain: `${verbPrefix}${q(name)}选项卡`, confidence: 'high', action: 'click' };
        case 'menuitem': return { caption: p(`${verbPrefix}${q(name)}菜单项`), plain: `${verbPrefix}${q(name)}菜单项`, confidence: 'high', action: 'click' };
        case 'option': return { caption: p(`${verbPrefix}${q(name)}选项`), plain: `${verbPrefix}${q(name)}选项`, confidence: 'high', action: 'click' };
        case 'checkbox': case 'radio': case 'switch': {
          // 点击勾选类控件：根据 checked（点击后状态由采集侧换算）生成
          const label = name || '选项';
          const on = info.checked !== false;
          const plain = on ? `勾选${q(label)}` : `取消勾选${q(label)}`;
          return { caption: p(plain), plain, confidence: 'high', action: 'click' };
        }
        case 'combobox': return { caption: p(`展开${q(name || '下拉框')}下拉框`), plain: `展开${q(name || '下拉框')}下拉框`, confidence: 'medium', action: 'click' };
        default: {
          // 普通文本/容器等：按可见文本当作可点击项
          if (name) return { caption: p(`${verbPrefix}${q(name)}`), plain: `${verbPrefix}${q(name)}`, confidence: 'medium', action: 'click' };
          const pt = info.point ? `（约 ${Math.round(info.point.x)}, ${Math.round(info.point.y)}）` : '';
          return { caption: p(`点击页面区域${pt}`), plain: `点击页面区域${pt}`, confidence: 'low', action: 'click' };
        }
      }
    }
    case 'toggle': {
      const label = name || '选项';
      const on = info?.checked !== false;
      const plain = on ? `勾选${q(label)}` : `取消勾选${q(label)}`;
      return { caption: p(plain), plain, confidence: 'high', action: 'toggle' };
    }
    case 'input': {
      const label = name || (info?.inputType === 'password' ? '密码' : '输入框');
      const isPassword = info?.inputType === 'password';
      const hasValue = d.hasValue ?? (d.value !== undefined && d.value !== '');
      if (isPassword) {
        const plain = hasValue ? `在${q(label)}中输入密码` : (d.hadPreviousValue ? `清空${q(label)}` : `在${q(label)}中未输入内容`);
        return { caption: p(plain), plain, confidence: 'high', action: 'input', redacted: true };
      }
      if (info?.redacted) {
        const plain = hasValue ? `在${q(label)}中输入内容（已脱敏）` : (d.hadPreviousValue ? `清空${q(label)}` : `在${q(label)}中未输入内容`);
        return { caption: p(plain), plain, confidence: 'high', action: 'input', redacted: true };
      }
      const val = d.value ?? '';
      if (val === '') {
        const plain = d.hadPreviousValue ? `清空${q(label)}` : `在${q(label)}中未输入内容`;
        return { caption: p(plain), plain, confidence: 'high', action: 'input' };
      }
      const shown = val.length > 60 ? val.slice(0, 60) + '…' : val;
      const plain = `在${q(label)}中输入${q(shown)}`;
      return { caption: p(plain), plain, confidence: 'high', action: 'input' };
    }
    case 'select': {
      const label = name || '下拉框';
      const val = cleanName(d.info?.selectedText ?? d.info?.value ?? d.value) || '（空）';
      const plain = `在${q(label)}下拉框中选择${q(val)}`;
      return { caption: p(plain), plain, confidence: 'high', action: 'select' };
    }
    case 'key': {
      if (d.combo) { const plain = `按下 ${d.combo}`; return { caption: p(plain), plain, confidence: 'high', action: 'key' }; }
      const k = d.key || '';
      if (k === 'Enter') { const plain = '按下 Enter 键'; return { caption: p(plain), plain, confidence: 'high', action: 'key' }; }
      if (k === 'Tab') { const plain = '按下 Tab 键'; return { caption: p(plain), plain, confidence: 'high', action: 'key' }; }
      if (k === 'Escape') { const plain = '按下 Esc 键'; return { caption: p(plain), plain, confidence: 'high', action: 'key' }; }
      const plain = `按下 ${k || '按键'}`;
      return { caption: p(plain), plain, confidence: 'high', action: 'key' };
    }
    case 'scroll': {
      const map: Record<string, string> = { down: '向下滚动页面', up: '向上滚动页面', top: '滚动到页面顶部', bottom: '滚动到页面底部' };
      const plain = map[d.scrollDir || 'down'] || '滚动页面';
      return { caption: p(plain), plain, confidence: 'high', action: 'scroll' };
    }
    case 'navigate': {
      const t = cleanName(d.pageTitle || d.url || '');
      const plain = t ? `跳转到${q(t)}页面` : '跳转到新页面';
      return { caption: p(plain), plain, confidence: 'medium', action: 'navigate' };
    }
    case 'manual':
    default:
      return { caption: p('（手动步骤，请输入说明）'), plain: '（手动步骤，请输入说明）', confidence: 'low', action: 'manual' };
  }
}

/** 批量生成无序列表节点（供扩展使用） */
export function bulletList(items: string[]): Block { return li(items); }
