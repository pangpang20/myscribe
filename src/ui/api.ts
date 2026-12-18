/** 扩展页面（库/编辑器/Popup/侧边栏）统一使用的 chrome API 适配，便于单测注入 */
export type Bg = { send: (msg: unknown) => Promise<unknown> };
export function browserBg(): Bg {
  return { send: (msg) => chrome.runtime.sendMessage(msg) as Promise<unknown> };
}
export async function post(msg: unknown): Promise<{ ok?: boolean; error?: string; [k: string]: unknown }> {
  try { return ((await chrome.runtime.sendMessage(msg)) ?? { ok: true }) as { ok?: boolean; error?: string }; }
  catch (e) { return { ok: false, error: String(e) }; }
}
export function extUrl(path: string): string { return chrome.runtime.getURL(path); }
export async function openTab(url: string): Promise<void> { await chrome.tabs.create({ url }); }
export function nowLabel(ts: number): string {
  const d = new Date(ts); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** 下载（<a download> + blob URL），不申请 downloads 权限 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
