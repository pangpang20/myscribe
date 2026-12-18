/**
 * 编辑器状态逻辑（与 Vue 解耦，可在 Node + fake-indexeddb 下直接单测）：
 * 加载指南、变更命令（含撤销/重做快照）、防抖自动保存、版本快照触发。
 */
import type { Annotation, AnnotationType, Guide, Step, VersionReason } from '@/core/types';
import { getGuide, putGuide, softDeleteGuide, duplicateGuide, patchGuide } from '@/storage/guides';
import { createVersion } from '@/storage/versions';
import { putBlob } from '@/storage/blobs';
import { getSettings } from '@/storage/settings';
import { GuideHistory } from './history';
import * as ops from './ops';

export interface EditorDeps {
  getGuide: typeof getGuide;
  putGuide: typeof putGuide;
  createVersion?: typeof createVersion;
  putBlob?: typeof putBlob;
  now?: () => number;
  /** 自动保存延迟（ms），默认 600 */
  saveDelay?: number;
  /** 触发自动版本所需的变更次数（空闲后），默认 10 */
  versionEvery?: number;
  onState?: (s: { dirty: boolean; saving: boolean; savedAt: number | null; error?: string }) => void;
}

export class GuideEditor {
  /** 当前指南的响应式视图（浏览器里用 Vue reactive 包装，保证模板随变更刷新；Node 单测里为普通对象） */
  guide: Guide;
  private history = new GuideHistory(120);
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private changeCount = 0;
  dirty = false; saving = false; savedAt: number | null = null; error = '';
  private readonly now: () => number;
  private readonly delay: number;
  private readonly versionEvery: number;
  versionCounter = 0;

  constructor(guide: Guide, private deps: EditorDeps) {
    this.guide = guide;
    this.now = deps.now ?? (() => Date.now());
    this.delay = deps.saveDelay ?? 600;
    this.versionEvery = deps.versionEvery ?? 10;
  }

  static async open(id: string, deps: EditorDeps, wrap?: <T extends object>(obj: T) => T): Promise<GuideEditor | null> {
    const g = await deps.getGuide(id);
    if (!g) return null;
    const ed = new GuideEditor(g, deps);
    if (wrap) ed.guide = wrap(ed.guide);
    return ed;
  }

  get canUndo(): boolean { return this.history.canUndo; }
  get canRedo(): boolean { return this.history.canRedo; }

  /** 应用一次可撤销的变更（fn 收到 clone 后的草稿，可直接修改或返回新对象） */
  mutate(fn: (draft: Guide) => Guide | void): void {
    // 注意：this.guide 可能是 Vue 响应式代理，必须用纯 JSON 克隆快照（structuredClone 不能克隆 Proxy）
    const before = JSON.parse(JSON.stringify(this.guide)) as Guide;
    let draft = JSON.parse(JSON.stringify(this.guide)) as Guide;
    const ret = fn(draft);
    if (ret) draft = ret;
    draft.updatedAt = this.now();
    this.history.push(before);
    this.guide = draft;
    this.markChanged();
  }

  private markChanged(): void {
    this.dirty = true;
    this.changeCount++;
    this.emit();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.delay);
  }

  private emit(): void { this.deps.onState?.({ dirty: this.dirty, saving: this.saving, savedAt: this.savedAt, error: this.error || undefined }); }

  /** 立即保存（落库 + 若变更累计 >= versionEvery 则空闲后自动快照） */
  async flush(opts: { snapshot?: VersionReason } = {}): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (!this.dirty && !opts.snapshot) return;
    const toSave = JSON.parse(JSON.stringify(this.guide)) as Guide;
    this.saving = true; this.emit();
    this.saveChain = this.saveChain.then(async () => {
      try {
        await this.deps.putGuide(toSave);
        this.savedAt = this.now();
        if (this.guide.updatedAt === toSave.updatedAt) this.dirty = false;
        this.error = '';
        const needAuto = opts.snapshot === 'auto' || (opts.snapshot === undefined && this.changeCount >= this.versionEvery);
        if (needAuto && this.deps.createVersion) {
          this.changeCount = 0;
          await this.deps.createVersion(JSON.parse(JSON.stringify(toSave)) as Guide, 'auto');
        } else if (opts.snapshot && this.deps.createVersion) {
          await this.deps.createVersion(JSON.parse(JSON.stringify(toSave)) as Guide, opts.snapshot);
        }
      } catch (e) { this.error = String(e); }
      finally { this.saving = false; this.emit(); }
    });
    await this.saveChain;
  }

  async saveVersion(label: string): Promise<void> {
    await this.flush();
    if (this.deps.createVersion) await this.deps.createVersion(JSON.parse(JSON.stringify(this.guide)) as Guide, 'manual', { label });
    this.changeCount = 0;
  }

  undo(): boolean {
    const prev = this.history.undo(this.guide);
    if (!prev) return false;
    this.guide = prev; this.dirty = true; this.emit();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.delay);
    return true;
  }
  redo(): boolean {
    const next = this.history.redo(this.guide);
    if (!next) return false;
    this.guide = next; this.dirty = true; this.emit();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.delay);
    return true;
  }

  // ---------- 步骤操作 ----------
  addStep(afterIndex?: number, caption = ''): number {
    let idx = 0;
    this.mutate((d) => { const r = ops.addManualStep(d, afterIndex, caption); idx = r.index; return r.guide; });
    return idx;
  }
  deleteStep(index: number): void { this.mutate((d) => ops.deleteStep(d, index)); }
  duplicateStep(index: number): void { this.mutate((d) => ops.duplicateStep(d, index)); }
  moveStep(index: number, dir: -1 | 1): void { this.mutate((d) => ops.moveStep(d, index, dir)); }
  /** 拖拽排序：把 from 位置的步骤移动到 to 位置 */
  reorderStep(from: number, to: number): void {
    this.mutate((d) => ({ ...d, steps: ops.reorderSteps(d.steps, from, to) }));
  }
  mergeNext(index: number): void { this.mutate((d) => ops.mergeNextStep(d, index)); }
  setCaption(index: number, text: string): void {
    this.mutate((d) => { const s = d.steps[index]; if (s) { s.caption = { type: 'doc', blocks: text.split('\n').map((l) => ({ kind: 'p', spans: l ? [{ t: 'text', v: l }] : [] })) }; s.status = undefined; } });
  }
  setAction(index: number, action: Step['action']): void { this.mutate((d) => { const s = d.steps[index]; if (s) s.action = action; }); }
  setNote(index: number, note: string): void { this.mutate((d) => { const s = d.steps[index]; if (s) s.note = note || undefined; }); }
  setView(index: number, view: Step['view']): void {
    this.mutate((d) => { const s = d.steps[index]; if (s) { s.view = { crop: { ...view.crop }, zoomLevel: Math.min(3, Math.max(1, view.zoomLevel)) }; } });
  }
  setAnnotations(index: number, list: Annotation[]): void { this.mutate((d) => { const s = d.steps[index]; if (s) s.annotations = list; }); }
  addAnnotation(index: number, ann: Annotation): void { this.mutate((d) => { const s = d.steps[index]; if (s) s.annotations = [...s.annotations, ann]; }); }
  removeAnnotation(index: number, id: string): void { this.mutate((d) => { const s = d.steps[index]; if (s) s.annotations = s.annotations.filter((a) => a.id !== id); }); }
  async replaceStepImage(index: number, file: Blob, dims?: { width: number; height: number }): Promise<void> {
    const put = this.deps.putBlob ?? putBlob;
    const blobId = await put(file, dims);
    let w = dims?.width ?? 0, h = dims?.height ?? 0;
    if (!w || !h) { const { browserImageLoader } = await import('@/render/bake'); const im = await browserImageLoader(file); w = im.width; h = im.height; im.close?.(); }
    this.mutate((d) => ops.replaceStepImage(d, index, { blobId, width: w, height: h }));
  }
  // ---------- 文档级 ----------
  setTitle(t: string): void { this.mutate((d) => { d.title = t; }); }
  setDescription(t: string): void { this.mutate((d) => { d.description = t; }); }
  setAuthor(t: string): void { this.mutate((d) => { d.author = t; }); }
  setTheme(patch: Partial<Guide['theme']>): void { this.mutate((d) => { d.theme = { ...d.theme, ...patch }; }); }
  toggleFavorite(): void { this.mutate((d) => { d.favorite = !d.favorite; }); }
  async setCoverFromFile(file: Blob): Promise<void> {
    const put = this.deps.putBlob ?? putBlob;
    const id = await put(file);
    this.setTheme({ coverBlobId: id });
  }
  dispose(): void { if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; } }
}

export const editorDepsDefault = (): EditorDeps => ({ getGuide, putGuide, createVersion, putBlob, now: () => Date.now() });
void softDeleteGuide; void duplicateGuide; void patchGuide; void getSettings;
export type { AnnotationType };
