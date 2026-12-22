/** API 请求噪声过滤：默认规则 + 用户自定义黑名单/白名单 */

export interface ApiNoiseOptions {
  /** 是否启用默认噪声过滤（默认开启） */
  defaultRules?: boolean;
  /** 用户自定义排除关键词：URL 包含任意一个即忽略（逗号 / 换行分隔） */
  excludeKeywords?: string;
  /** 只记录包含这些关键词的 URL（逗号 / 换行分隔；为空表示不限制） */
  includeKeywords?: string;
  /** 是否忽略静态资源（默认开启，由调用方传入） */
  ignoreStatic?: boolean;
}

/** 默认排除的 URL 片段 / 域名（大小写不敏感） */
export const DEFAULT_EXCLUDE_PATTERNS: string[] = [
  // 监控埋点
  '/track', '/tracking', '/analytics', '/beacon', '/collect', '/metrics', '/telemetry',
  '/sentry', '/log', '/logs', '/report', '/event', '/events',
  // 心跳 / 轮询 / 状态
  '/health', '/healthy', '/ping', '/pong', '/heartbeat', '/alive', '/status',
  // 预取 / 预加载
  '/prefetch', '/preload',
  // 第三方统计 / 错误上报
  'google-analytics.com', 'googletagmanager.com', 'analytics.google.com',
  'sentry.io', 'mixpanel.com', 'clarity.ms', 'hotjar.com',
  'hm.baidu.com', 'cnzz.com', 'umeng.com', 'baidu.com/hm.gif',
  // 本地开发热更新
  '/@vite/client', '/__webpack_hmr', '/hot-update.', '/sockjs-node', '/.well-known/',
  // 调试资源
  '.map',
  // 本机大模型 / 开发工具用量统计（不属于被录制网页的业务 API）
  '127.0.0.1:3800/api/usage', 'localhost:3800/api/usage',
  '127.0.0.1:3800/api/', 'localhost:3800/api/',
];

/** OPTIONS 预检不记录 */
export const IGNORED_METHODS = ['OPTIONS'];

/** 静态资源扩展名 */
export const STATIC_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|css|woff2?|ttf|eot|mp4|webm|mp3)(\?|$)/i;

export function parseKeywords(input: string | undefined): string[] {
  if (!input) return [];
  return input.split(/[,\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** 判断一个请求是否应被忽略 */
export function isNoiseRequest(args: {
  url: string;
  method?: string;
  mime?: string;
  options?: ApiNoiseOptions;
}): boolean {
  const { url, method = '', mime = '', options = {} } = args;
  const lower = url.toLowerCase();
  const defaultRules = options.defaultRules !== false;

  if (IGNORED_METHODS.includes(method.toUpperCase())) return true;
  if (options.ignoreStatic !== false && (STATIC_EXT_RE.test(url) || /^(image|font|media)\//.test(mime))) return true;
  if (defaultRules && DEFAULT_EXCLUDE_PATTERNS.some((p) => lower.includes(p))) return true;

  const excludes = parseKeywords(options.excludeKeywords);
  if (excludes.some((k) => lower.includes(k))) return true;

  const includes = parseKeywords(options.includeKeywords);
  if (includes.length && !includes.some((k) => lower.includes(k))) return true;

  return false;
}
