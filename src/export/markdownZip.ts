import JSZip from 'jszip';
import { formatDate, safeZipName, type ExportModel } from './model';
import { renderMarkdown, type MdStep } from './markdown';

/** 导出 Markdown 压缩包：<标题>/README.md + images/step-01.webp …（相对路径，适配 Notion / GitHub / Typora） */
export async function exportMarkdownZip(model: ExportModel): Promise<{ blob: Blob; fileName: string }> {
  const zip = new JSZip();
  const steps: MdStep[] = [];
  const folderName = safeZipName(model.title);
  for (const s of model.steps) {
    const ext = s.image?.ext ?? 'webp';
    const path = `images/step-${String(s.index).padStart(2, '0')}.${ext}`;
    if (s.image) zip.file(`${folderName}/${path}`, s.image.blob);
    steps.push({ index: s.index, caption: s.caption, note: s.note, imagePath: s.image ? path : null, hasImage: !!s.image });
  }
  const { markdown } = renderMarkdown({
    title: model.title, description: model.description, author: model.author, createdAtText: formatDate(model.createdAt),
    steps,
  });
  zip.file(`${folderName}/README.md`, markdown);
  zip.file(`${folderName}/manifest.json`, JSON.stringify({
    schemaVersion: 1, exportedAt: model.exportedAt, title: model.title,
    steps: model.steps.map((s) => ({ index: s.index, file: steps[s.index - 1].imagePath })),
  }, null, 2));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return { blob, fileName: `${folderName}.zip` };
}
