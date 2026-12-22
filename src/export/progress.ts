/** 导出详细进度状态：跨 Worker 池 / 导出模型 / 导出文件生成共享，供编辑器 UI 实时展示 */

export type ExportStage = 'prepare' | 'bake' | 'encode' | 'write';
/** 后半段可展示的细粒度操作；bake 阶段仍按步骤/Worker 展示 */
export type ExportSubStage = 'images' | 'document' | 'blob' | 'file' | 'none';
export type ExportWorkerStatus = 'idle' | 'baking' | 'fallback' | 'error';

export interface ExportWorkerState {
  id: number;
  status: ExportWorkerStatus;
  stepIndex: number | null;
  startedAt: number | null;
  finishedCount: number;
}

export interface ExportStepDetail {
  index: number;
  total: number;
  stage: ExportStage;
  elapsedMs: number;
  etaMs: number | null;
  detail: string;
  at: number;
}

export interface ExportProgressSnapshot {
  stage: ExportStage;
  subStage: ExportSubStage;
  done: number;
  total: number;
  percent: number;
  elapsedMs: number;
  etaMs: number | null;
  workers: ExportWorkerState[];
  fallbackCount: number;
  recent: ExportStepDetail[];
  message: string;
  currentItem: string;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60), rest = s % 60;
  return `${m} 分 ${String(rest).padStart(2, '0')} 秒`;
}

export interface ExportProgressController {
  snapshot(): ExportProgressSnapshot;
  setStage(stage: ExportStage, message?: string, total?: number): void;
  onWorkerStart(workerId: number, stepIndex: number): void;
  onWorkerDone(workerId: number, stepIndex: number): void;
  onFallback(stepIndex: number, reason?: string): void;
  onStepDone(index: number, total: number, detail?: string): void;
  setSubStage(sub: ExportSubStage, message?: string, currentItem?: string): void;
  setPhaseProgress(done: number, total: number, message?: string, detail?: string): void;
}

/** 创建线程安全的进度控制器：所有状态变化都更新同一快照，UI 只需定时/被动读取 */
export function createExportProgress(opts: { concurrency: number; now?: () => number; maxRecent?: number }): ExportProgressController {
  const now = opts.now ?? (() => Date.now());
  const maxRecent = opts.maxRecent ?? 8;
  const startedAt = now();
  let stage: ExportStage = 'prepare';
  let subStage: ExportSubStage = 'none';
  let message = '准备图片…';
  let currentItem = '';
  let total = 0;
  let done = 0;
  let fallbackCount = 0;
  let phaseDone = 0;
  let phaseTotal = 0;
  let phaseStartedAt = now();
  const workers: ExportWorkerState[] = Array.from({ length: Math.max(1, opts.concurrency) }, (_, i) => ({
    id: i + 1, status: 'idle', stepIndex: null, startedAt: null, finishedCount: 0,
  }));
  const recent: ExportStepDetail[] = [];

  const eta = (): number | null => {
    if (stage !== 'bake') {
      if (phaseDone <= 0 || phaseTotal <= 0 || phaseDone >= phaseTotal) return null;
      const elapsed = Math.max(1, now() - phaseStartedAt);
      return Math.round((elapsed / phaseDone) * (phaseTotal - phaseDone));
    }
    if (done <= 0 || total <= 0 || done >= total) return null;
    const elapsed = now() - startedAt;
    return Math.round((elapsed / done) * (total - done));
  };
  const makeSnapshot = (): ExportProgressSnapshot => {
    const isBake = stage === 'bake';
    const shownDone = isBake ? done : phaseDone;
    const shownTotal = isBake ? total : phaseTotal;
    return {
      stage, subStage, done: shownDone, total: shownTotal,
      percent: shownTotal > 0 ? Math.min(100, Math.round((shownDone / shownTotal) * 100)) : 0,
      elapsedMs: now() - startedAt,
      etaMs: eta(),
      workers: workers.map((w) => ({ ...w })),
      fallbackCount,
      recent: [...recent],
      message,
      currentItem,
    };
  };

  return {
    snapshot: makeSnapshot,
    setStage(next, msg, nextTotal) {
      stage = next;
      if (msg) message = msg;
      if (typeof nextTotal === 'number') total = nextTotal;
      if (next !== 'bake') { phaseDone = 0; phaseTotal = 0; phaseStartedAt = now(); }
      else subStage = 'none';
    },
    setSubStage(sub, msg, item) {
      subStage = sub;
      if (msg) message = msg;
      if (typeof item === 'string') currentItem = item;
      phaseDone = 0; phaseTotal = 0;
    },
    setPhaseProgress(done, total, msg, detail) {
      phaseDone = done; phaseTotal = total;
      if (msg) message = msg;
      if (detail) {
        recent.unshift({ index: done, total, stage, elapsedMs: now() - startedAt, etaMs: eta(), detail, at: now() });
        if (recent.length > maxRecent) recent.length = maxRecent;
      }
    },
    onWorkerStart(workerId, stepIndex) {
      const w = workers[(workerId - 1) % workers.length];
      if (!w) return;
      w.status = 'baking'; w.stepIndex = stepIndex; w.startedAt = now();
    },
    onWorkerDone(workerId, stepIndex) {
      const w = workers[(workerId - 1) % workers.length];
      if (!w) return;
      w.stepIndex = null; w.startedAt = null; w.finishedCount++;
      w.status = 'idle';
      if (stepIndex > done) done = stepIndex;
    },
    onFallback(stepIndex, reason) {
      fallbackCount++;
      const msg = `Worker 回退主线程：第 ${stepIndex} 步${reason ? '（' + reason + '）' : ''}`;
      message = msg;
      recent.unshift({ index: stepIndex, total, stage: 'bake', elapsedMs: now() - startedAt, etaMs: eta(), detail: msg, at: now() });
      if (recent.length > maxRecent) recent.length = maxRecent;
    },
    onStepDone(index, totalSteps, detail) {
      if (stage !== 'bake') return;
      total = totalSteps;
      done = Math.max(done, index);
      const entry: ExportStepDetail = {
        index, total: totalSteps, stage: 'bake',
        elapsedMs: now() - startedAt, etaMs: eta(),
        detail: detail ?? `第 ${index}/${totalSteps} 步烘焙完成`,
        at: now(),
      };
      recent.unshift(entry);
      if (recent.length > maxRecent) recent.length = maxRecent;
      message = `已烘焙第 ${index}/${totalSteps} 步 · ${formatDuration(now() - startedAt)}`;
    },
  };
}
