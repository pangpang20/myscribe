/** 导出烘焙 Worker：每个 Worker 独立解码/编码，避免阻塞编辑器 UI。IndexedDB 在扩展 Worker 中可用。 */
import { getBlob } from '@/storage/blobs';
import { bakeStepImage } from '@/render/bake';
import type { ExportBakeImage, ExportBakeResult, ExportWorkerRequest, ExportWorkerResponse } from './exportWorkerTypes';

self.onmessage = async (event: MessageEvent<ExportWorkerRequest>) => {
  const { id, payload } = event.data;
  const reply = (msg: ExportWorkerResponse) => (self as unknown as Worker).postMessage(msg);
  try {
    const { step, index, showNumbers, accentColor } = payload;
    const rec = step.image ? await getBlob(step.image.blobId) : null;
    let image: ExportBakeImage | null = null;
    let fullImage: ExportBakeImage | null = null;
    if (rec && step.image) {
      const focus = await bakeStepImage(rec.blob, step.image.width, step.image.height, step.view, step.annotations, {
        mime: 'image/png', quality: 1, maxEdge: 0,
        stepNumber: showNumbers ? index : undefined, accentColor,
      });
      image = { blob: focus.blob, ext: 'png', width: focus.width, height: focus.height };
      const full = await bakeStepImage(rec.blob, step.image.width, step.image.height,
        { crop: { x: 0, y: 0, w: step.image.width, h: step.image.height }, zoomLevel: 1 },
        step.annotations,
        { mime: 'image/png', quality: 1, maxEdge: 0, stepNumber: undefined, accentColor });
      fullImage = { blob: full.blob, ext: 'png', width: full.width, height: full.height };
    }
    reply({ id, ok: true, result: { index, image, fullImage } });
  } catch (e) {
    reply({ id, ok: false, error: String(e) });
  }
};
