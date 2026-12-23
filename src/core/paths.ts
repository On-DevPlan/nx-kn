// 路径与安全校验：项目里所有「东西放哪」都从这里取，不在别处拼字符串。
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { badInput } from './errors/index.js';
import type { SafeRelPath } from './brand.js';

// ---- 项目标识 ----
export const APP_NAME = 'nx-kn';
export const APP_TITLE = 'nx-kn';
export const APP_DESC = 'Obsidian 知识库检索（zg 可选引擎）';

// ---- 数据目录（用户主目录下，可用环境变量覆盖）----
export const APP_DIR = join(homedir(), '.nx-kn');
export const STORE_PATH = join(APP_DIR, 'store.json');

// ---- 资料采集（外部源）----
export const CRAWL_MANIFEST = '.nx-kn-crawl.json';

export function dataDirFromEnv(): string {
  return dirname(storePathFromEnv());
}

export function sourcesDir(): string {
  return join(dataDirFromEnv(), 'sources');
}

export function sourceDirOf(name: string): string {
  return join(sourcesDir(), String(name));
}

export const CRAWL_UA = 'nx-kn (+https://github.com/On-DevPlan/nx-kn)';

export const CRAWL_ENGINES = ['node', 'skill-seekers'] as const;
export type CrawlEngine = (typeof CRAWL_ENGINES)[number];
export const DEFAULT_CRAWL_ENGINE: CrawlEngine = 'skill-seekers';

export const CRAWL_DELAY_ENV = 'NX_KN_CRAWL_DELAY_MS';

export function crawlDelayMs(): number {
  const v = process.env[CRAWL_DELAY_ENV];
  if (v !== undefined && String(v).trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 300;
}

// ---- 守护（watch）----
export const WATCH_DEBOUNCE_ENV = 'NX_KN_WATCH_DEBOUNCE_MS';

export function watchDebounceMs(): number {
  const v = process.env[WATCH_DEBOUNCE_ENV];
  if (v !== undefined && String(v).trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 1500;
}

// ---- 端口 ----
export const DEFAULT_PORT = 7881;

// ---- 知识库（Obsidian vault）----
export const VAULT_ENV = 'NX_KN_VAULT';
export const VAULT_EXCLUDES = ['.obsidian', '.trash'];
export const DEFAULT_EMBEDDING = 'local/qwen3-embedding-0.6b';
export const EMBEDDING_ENV = 'NX_KN_EMBEDDING';

export function defaultEmbeddingFromEnv(): string {
  const v = process.env[EMBEDDING_ENV];
  return v && String(v).trim() ? String(v).trim() : DEFAULT_EMBEDDING;
}

// ---- obsidian 域 ----
export const OBSIDIAN_VAULT_ENV = 'NX_OBSIDIAN_VAULT';

export const OBSIDIAN_DEFAULT_DOCS: Record<string, string> = {
  content: 'nx-kn/base-content.md',
  questionnaire: 'nx-kn/questionnaire.md',
  frontmatter: 'nx-kn/frontmatter-spec.md',
};

export function obsidianVaultFromEnv(): string | null {
  const v = process.env[OBSIDIAN_VAULT_ENV];
  return v && String(v).trim() ? String(v).trim() : null;
}

// 测试必须能指向临时目录，否则会写脏用户的真实数据。
export const STORE_ENV = 'NX_KN_STORE';

export function storePathFromEnv(): string {
  return process.env[STORE_ENV] || STORE_PATH;
}

export function vaultPathFromEnv(): string | null {
  return process.env[VAULT_ENV] || null;
}

// ---- 输入校验 ----
export function assertSafeName(name: unknown, label = '名称'): string {
  if (!name || typeof name !== 'string') throw badInput(`${label}不能为空`);
  if (/[\\/]/.test(name) || name.includes('..') || name.startsWith('.')) {
    throw badInput(`非法 ${label}: ${name}`);
  }
  return name;
}

export function assertSafeRelPath(
  input: unknown,
  { label = '文件路径', allowSubdir = true }: { label?: string; allowSubdir?: boolean } = {},
): SafeRelPath {
  if (!input || typeof input !== 'string') throw badInput(label + '不能为空');
  if (/^([a-zA-Z]:|[\\/])/.test(input)) throw badInput(label + '必须是相对路径: ' + input);
  const segments = input.split(/[\\/]+/).filter((x) => x !== '' && x !== '.');
  if (!segments.length) throw badInput('非法 ' + label + ': ' + input);
  if (segments.includes('..')) throw badInput(label + '不得包含 ..: ' + input);
  if (!allowSubdir && segments.length > 1) {
    throw badInput(label + '不能包含路径分隔符: ' + input);
  }
  return segments.join('/') as SafeRelPath;
}
