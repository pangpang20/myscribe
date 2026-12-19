import JSZip from 'jszip';
import { formatDate, safeZipName, type ExportModel } from './model';
import { renderMarkdown, type MdStep } from './markdown';
import { renderApiMarkdown } from './api-block';

/** 导出 Markdown 压缩包：<标题>/README.md + images/step-01.webp …（相对路径，适配 Notion / GitHub / Typora） */
export async function exportMarkdownZip(model: ExportModel): Promise<{ blob: Blob; fileName: string }> {
  const zip = new JSZip();
  const steps: MdStep[] = [];
  const folderName = safeZipName(model.title);
  for (const s of model.steps) {
    const ext = s.image?.ext ?? 'webp';
    const path = `images/step-${String(s.index).padStart(2, '0')}-focus.${ext}`;
    const fullExt = s.fullImage?.ext ?? ext;
    const fullPath = `images/step-${String(s.index).padStart(2, '0')}-full.${fullExt}`;
    if (s.image) zip.file(`${folderName}/${path}`, s.image.blob);
    if (s.fullImage) zip.file(`${folderName}/${fullPath}`, s.fullImage.blob);
    if (s.vectorSvg) zip.file(`${folderName}/images/step-${String(s.index).padStart(2, '0')}-vector.svg`, s.vectorSvg);
    const apiMd = renderApiMarkdown(s.apiRecords ?? []);
    steps.push({ index: s.index, caption: s.caption, note: s.note, imagePath: s.image ? path : null, fullImagePath: s.fullImage ? fullPath : null, hasImage: !!s.image, apiMarkdown: apiMd || undefined });
  }
  const { markdown } = renderMarkdown({
    title: model.title, description: model.description, author: model.author, createdAtText: formatDate(model.createdAt),
    steps,
  });
  zip.file(`${folderName}/README.md`, markdown);
  zip.file(`${folderName}/manifest.json`, JSON.stringify({
    schemaVersion: 1, exportedAt: model.exportedAt, title: model.title,
    steps: model.steps.map((s) => ({ index: s.index, focus: steps[s.index - 1].imagePath, full: steps[s.index - 1].fullImagePath ?? null })),
  }, null, 2));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return { blob, fileName: `${folderName}.zip` };
}
