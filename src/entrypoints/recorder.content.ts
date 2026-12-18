import { captureAction } from '@/capture/recorder';

/**
 * 录制内容脚本：仅录制期间动态注入（registration: 'runtime'，见 background.ts）。
 * 采集用户真实操作（isTrusted），解析目标元素语义，生成动作草稿发给后台；不阻止页面默认行为。
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  allFrames: true,
  runAt: 'document_start',
  main() {
    captureAction();
  },
});
