import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  // 构建产物直接落在 dist/，整目录即为可「加载已解压的扩展程序」安装的扩展
  outDir: 'dist',
  outDirTemplate: '',
  srcDir: 'src',
  manifest: {
    name: 'MyScribe 本地操作指南',
    short_name: 'MyScribe',
    version: '0.1.0',
    description: '本地录制网页操作并自动生成图文步骤，可编辑，可导出 HTML / Word / Markdown / PDF。无需账号、无网络请求。',
    minimum_chrome_version: '116',
    permissions: ['storage', 'unlimitedStorage', 'scripting', 'tabs', 'webNavigation', 'sidePanel', 'debugger'],
    // 截图 API（captureVisibleTab）在 MV3 下要求 <all_urls> 主机权限或手势授予的 activeTab；这里声明 <all_urls>（不匹配扩展页/chrome://）
    host_permissions: ['<all_urls>'],
    action: { default_title: 'MyScribe 录制' },
    side_panel: { default_path: 'sidepanel.html' },
    commands: {
      'toggle-pause': { suggested_key: { default: 'Alt+Shift+P' }, description: '暂停/继续录制' },
      'undo-last-step': { suggested_key: { default: 'Alt+Shift+Z' }, description: '撤销上一步' },
      'stop-recording': { suggested_key: { default: 'Alt+Shift+S' }, description: '停止录制并打开编辑器' },
    },
  },
});
