/** 截图落库：一次 fetch + 一次位图解码 + 一次内容寻址写入（长会话内存/CPU 优化） */
import { putBlob } from '@/storage/blobs';
import type { Step } from '@/core/types';

export interface StoredScreenshot {
  image: NonNullable<Step['image']>;
  width: number;
  height: number;
}

/**
 * 把 captureVisibleTab 返回的 dataURL 存成 PNG Blob 并返回原图尺寸。
 *
 * 旧实现为了探测尺寸会先 createImageBitmap 一次，随后 storeScreenshot 再 fetch + createImageBitmap 一次，
 * 同一步骤解码两张全尺寸位图（1280×900 约 4.6MB/张）。这里合并为一次解码，并立即 close 位图。
 */
export async function storeScreenshotOnce(dataUrl: string): Promise<StoredScreenshot> {
  const png = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(png);
  try {
    const width = bmp.width;
    const height = bmp.height;
    const blobId = await putBlob(png, { width, height });
    return { image: { blobId, width, height }, width, height };
  } finally {
    bmp.close?.();
  }
}
