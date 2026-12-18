import type { Guide } from '@/core/types';

/** 编辑器命令历史：保存每次变更前的快照（JSON 字符串），支持撤销/重做，最多 max 步 */
export class GuideHistory {
  private past: string[] = [];
  private future: string[] = [];
  constructor(private max = 100) {}
  /** 在应用一次变更前调用，传入当前状态 */
  push(before: Guide): void {
    this.past.push(JSON.stringify(before));
    if (this.past.length > this.max) this.past.shift();
    this.future = [];
  }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  /** 撤销：传入当前状态，返回上一状态；无可撤销返回 null */
  undo(current: Guide): Guide | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(JSON.stringify(current));
    return JSON.parse(prev) as Guide;
  }
  redo(current: Guide): Guide | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(JSON.stringify(current));
    return JSON.parse(next) as Guide;
  }
  clear(): void { this.past = []; this.future = []; }
  get undoDepth(): number { return this.past.length; }
  get redoDepth(): number { return this.future.length; }
}
