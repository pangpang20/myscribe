import { describe, it, expect } from 'vitest';
import { createExportProgress, formatDuration } from '@/export/progress';

describe('formatDuration', () => {
  it('秒与分秒格式化', () => {
    expect(formatDuration(0)).toBe('0 秒');
    expect(formatDuration(59000)).toBe('59 秒');
    expect(formatDuration(60000)).toBe('1 分 00 秒');
    expect(formatDuration(125000)).toBe('2 分 05 秒');
  });
});

describe('createExportProgress', () => {
  it('初始状态与阶段切换', () => {
    let t = 1000;
    const p = createExportProgress({ concurrency: 4, now: () => t });
    expect(p.snapshot().workers).toHaveLength(4);
    expect(p.snapshot().stage).toBe('prepare');
    p.setStage('bake', '多线程烘焙中', 100);
    t = 2000;
    const s = p.snapshot();
    expect(s.stage).toBe('bake');
    expect(s.total).toBe(100);
    expect(s.percent).toBe(0);
    expect(s.elapsedMs).toBe(1000);
  });

  it('Worker 状态与步骤完成同步更新，并计算 ETA', () => {
    let t = 0;
    const p = createExportProgress({ concurrency: 2, now: () => t });
    p.setStage('bake', '烘焙中', 10);
    p.onWorkerStart(1, 1);
    p.onWorkerStart(2, 2);
    expect(p.snapshot().workers.map((w) => w.status)).toEqual(['baking', 'baking']);
    expect(p.snapshot().workers.map((w) => w.stepIndex)).toEqual([1, 2]);
    t = 1000;
    p.onWorkerDone(1, 1);
    p.onStepDone(1, 10);
    expect(p.snapshot().workers[0].status).toBe('idle');
    expect(p.snapshot().workers[0].finishedCount).toBe(1);
    expect(p.snapshot().done).toBe(1);
    expect(p.snapshot().etaMs).toBe(9000);
    expect(p.snapshot().recent[0].detail).toContain('第 1/10 步');
    t = 1500;
    p.onWorkerDone(2, 2);
    p.onStepDone(2, 10);
    expect(p.snapshot().etaMs).toBe(6000);
  });

  it('记录 Worker 回退并保持最近明细上限', () => {
    let t = 0;
    const p = createExportProgress({ concurrency: 2, now: () => t, maxRecent: 3 });
    p.setStage('bake', '烘焙中', 10);
    for (let i = 1; i <= 5; i++) { t += 100; p.onStepDone(i, 10); }
    expect(p.snapshot().recent).toHaveLength(3);
    expect(p.snapshot().recent.map((r) => r.index)).toEqual([5, 4, 3]);
    p.onFallback(6, 'DataCloneError');
    expect(p.snapshot().fallbackCount).toBe(1);
    expect(p.snapshot().recent[0].detail).toContain('DataCloneError');
    expect(p.snapshot().message).toContain('Worker 回退主线程');
  });

  it('全部完成后 ETA 为 null 且进度 100%', () => {
    let t = 0;
    const p = createExportProgress({ concurrency: 2, now: () => t });
    p.setStage('bake', '烘焙中', 2);
    t = 500; p.onStepDone(1, 2);
    t = 1000; p.onStepDone(2, 2);
    expect(p.snapshot().percent).toBe(100);
    expect(p.snapshot().etaMs).toBeNull();
  });
});

describe('createExportProgress 后半段细化', () => {
  it('切换子阶段后进度使用阶段内分母并显示当前项目', () => {
    let t = 100;
    const p = createExportProgress({ concurrency: 4, now: () => t });
    p.setStage('bake', '烘焙', 100);
    p.onStepDone(100, 100);
    p.setStage('encode', '生成文件');
    p.setSubStage('images', '压缩并内联图片', '封面 → 每步局部图');
    t = 200;
    p.setPhaseProgress(25, 100, '压缩并内联图片 25/100', '已内联 step-25-focus');
    const s = p.snapshot();
    expect(s.stage).toBe('encode');
    expect(s.subStage).toBe('images');
    expect(s.currentItem).toBe('封面 → 每步局部图');
    expect(s.done).toBe(25);
    expect(s.total).toBe(100);
    expect(s.percent).toBe(25);
    expect(s.recent[0].detail).toContain('step-25-focus');
    expect(s.etaMs).toBe(300); // 25/100 用 100ms，剩余 75 * 4ms
  });

  it('bake 阶段 onStepDone 不再写入 encode 明细', () => {
    const p = createExportProgress({ concurrency: 4, now: () => 0 });
    p.setStage('bake', '烘焙', 10);
    p.onStepDone(1, 10);
    p.onStepDone(2, 10);
    expect(p.snapshot().recent).toHaveLength(2);
  });
});
