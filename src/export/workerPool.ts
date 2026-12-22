/** 有界 Web Worker 池：把每步烘焙任务分发到多个 Worker，失败/不可用时由调用方回退主线程。 */
import type { ExportBakePayload, ExportBakeResult, ExportWorkerRequest, ExportWorkerResponse } from './exportWorkerTypes';

export interface WorkerPoolOptions {
  size: number;
  log?: (...a: unknown[]) => void;
  createWorker?: () => Worker;
  onWorkerStart?: (workerId: number, stepIndex: number) => void;
  onWorkerDone?: (workerId: number, stepIndex: number) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  jobId: number | null;
  stepIndex: number | null;
  resolve: ((r: ExportBakeResult) => void) | null;
  reject: ((e: Error) => void) | null;
}

/** Vue reactive Proxy / 函数等非结构化克隆值必须剥离：Step 按契约是可 JSON 化的纯数据 */
function toPlainPayload(payload: ExportBakePayload): ExportBakePayload {
  return JSON.parse(JSON.stringify(payload)) as ExportBakePayload;
}

interface QueuedJob {
  payload: ExportBakePayload;
  resolve: (r: ExportBakeResult) => void;
  reject: (e: Error) => void;
}

export class ExportWorkerPool {
  private slots: WorkerSlot[] = [];
  private queue: QueuedJob[] = [];
  private nextId = 1;
  private disposed = false;
  private readonly createWorker: () => Worker;

  constructor(private opts: WorkerPoolOptions) {
    this.createWorker = opts.createWorker ?? (() => new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' }));
  }

  get size(): number { return this.slots.length; }

  run(payload: ExportBakePayload): Promise<ExportBakeResult> {
    if (this.disposed || typeof Worker === 'undefined') return Promise.reject(new Error('Worker 不可用'));
    return new Promise((resolve, reject) => {
      this.queue.push({ payload, resolve, reject });
      this.ensureSlots();
      this.pump();
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots) {
      slot.reject?.(new Error('导出已结束'));
      slot.worker.terminate();
    }
    this.slots = [];
    for (const job of this.queue) job.reject(new Error('导出已结束'));
    this.queue = [];
  }

  private ensureSlots(): void {
    while (this.slots.length < this.opts.size) {
      let worker: Worker;
      try { worker = this.createWorker(); } catch (e) { this.opts.log?.('worker create failed', String(e)); return; }
      const slotIndex = this.slots.length + 1;
      const slot: WorkerSlot = { worker, busy: false, jobId: null, stepIndex: null, resolve: null, reject: null };
      worker.onmessage = (ev: MessageEvent<ExportWorkerResponse>) => {
        const msg = ev.data;
        if (msg.id !== slot.jobId) return;
        const resolve = slot.resolve, reject = slot.reject;
        const stepIndex = resolve ? slot.stepIndex ?? 0 : 0;
        this.free(slot);
        this.opts.onWorkerDone?.(slotIndex, stepIndex);
        if (msg.ok) resolve?.(msg.result);
        else reject?.(new Error(msg.error));
        this.pump();
      };
      worker.onerror = (ev) => {
        const err = ev.message || 'worker error';
        this.opts.log?.('worker error', err);
        const reject = slot.reject;
        this.free(slot);
        this.opts.onWorkerDone?.(slotIndex, slot.jobId ?? 0);
        reject?.(new Error(err));
        this.pump();
      };
      this.slots.push(slot);
    }
  }

  private free(slot: WorkerSlot): void {
    slot.busy = false; slot.jobId = null; slot.stepIndex = null; slot.resolve = null; slot.reject = null;
  }

  private pump(): void {
    if (this.disposed) return;
    for (const slot of this.slots) {
      if (slot.busy || !this.queue.length) continue;
      const job = this.queue.shift()!;
      const id = this.nextId++;
      slot.busy = true; slot.jobId = id; slot.stepIndex = job.payload.index; slot.resolve = job.resolve; slot.reject = job.reject;
      this.opts.onWorkerStart?.(this.slots.indexOf(slot) + 1, job.payload.index);
      let req: ExportWorkerRequest;
      try { req = { id, payload: toPlainPayload(job.payload) }; }
      catch (e) {
        const reject = slot.reject;
        this.free(slot);
        this.opts.onWorkerDone?.(this.slots.indexOf(slot) + 1, job.payload.index);
        reject?.(e instanceof Error ? e : new Error(String(e)));
        continue;
      }
      try { slot.worker.postMessage(req); }
      catch (e) {
        const reject = slot.reject;
        this.free(slot);
        this.opts.onWorkerDone?.(this.slots.indexOf(slot) + 1, job.payload.index);
        reject?.(e instanceof Error ? e : new Error(String(e)));
      }
    }
  }
}
