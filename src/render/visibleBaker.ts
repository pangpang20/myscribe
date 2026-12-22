/**
 * 可见性驱动的画布烘焙调度（长文档优化）。
 *
 * 旧实现每张 StepCard 挂载后立即烘焙截图，900 步会同时持有 900 张全尺寸 canvas 位图。
 * 这里只让进入视口的卡片烘焙，离开视口立即释放 canvas backing store；
 * 组件属性变化也只在可见时重绘，并用 seq 丢弃异步渲染期间的过期结果。
 */

export interface VisibleBakerDeps {
  /** 真正的烘焙；seq 用于异步结束时判断是否仍然有效 */
  render: (seq: number) => Promise<void>;
  /** 离屏时释放已绘制的位图（清空 canvas 宽高） */
  release: () => void;
  /** 延迟调度（由调用方用 setTimeout 实现） */
  schedule: (delayMs: number) => void;
  /** 取消尚未触发的调度 */
  cancel: () => void;
  log?: (...a: unknown[]) => void;
}

export class VisibleBaker {
  private visible = false;
  private scheduled = false;
  private seq = 0;

  constructor(private deps: VisibleBakerDeps) {}

  get isVisible(): boolean { return this.visible; }
  get currentSeq(): number { return this.seq; }

  /** 元素进入视口 */
  enter(): void {
    if (this.visible) return;
    this.visible = true;
    this.deps.log?.('bake visible');
    this.request();
  }

  /** 元素离开视口：丢弃进行中的渲染并释放位图 */
  leave(): void {
    if (!this.visible) return;
    this.visible = false;
    this.seq++;
    this.scheduled = false;
    this.deps.cancel();
    this.deps.release();
    this.deps.log?.('bake hidden');
  }

  /** 数据变化请求重绘（不可见时忽略） */
  request(): void {
    if (!this.visible) return;
    this.deps.cancel();
    this.scheduled = true;
    this.deps.schedule(60);
  }

  /** 由 schedule 触发；只执行最后一次调度，且必须仍处于可见状态 */
  async fire(): Promise<void> {
    if (!this.scheduled || !this.visible) return;
    this.scheduled = false;
    const seq = ++this.seq;
    try {
      await this.deps.render(seq);
    } catch (e) {
      this.deps.log?.('bake failed', String(e));
    }
  }
}
