/** 导出 Worker 主线程与 Worker 之间的纯数据协议（全部可结构化克隆） */
import type { Step } from '@/core/types';

export interface ExportBakePayload {
  index: number;
  step: Step;
  showNumbers: boolean;
  accentColor: string;
}

export interface ExportBakeImage {
  blob: Blob;
  ext: 'webp' | 'png' | 'jpeg';
  width: number;
  height: number;
}

export interface ExportBakeResult {
  index: number;
  image: ExportBakeImage | null;
  fullImage: ExportBakeImage | null;
}

export interface ExportWorkerRequest {
  id: number;
  payload: ExportBakePayload;
}

export type ExportWorkerResponse =
  | { id: number; ok: true; result: ExportBakeResult }
  | { id: number; ok: false; error: string };
