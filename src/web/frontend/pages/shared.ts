// 各页共用的 action 调用收口：页面不裸写 fetch，一律经这里。
// 传输层是手写的 api()（错误信封与超时），类型来自生成的 apiclient。
import { api } from '../api/client.js';
import { createApiClient, type ApiClient, type Transport } from '../api/client.generated.js';

const request: Transport['request'] = (method, path, body) => api(path, { method, body });

export const client: ApiClient = createApiClient({ request });

// 视图模型：页面只读它需要的字段。后端出参的完整形状由 action 实现决定，
// 这里显式声明「本页用到的部分」，字段改名时编译期就会红。
export interface Hit {
  n: number;
  matchedBy: string[];
  score: number | null;
  path: string;
  start: number;
  end: number;
  heading: string | null;
  headingLevel: number | null;
  snippet: string;
  vault?: string;
  vaultName?: string;
}

export interface KbQueryResult {
  status: string;
  engine?: string;
  needIndex?: boolean;
  query?: string;
  hits: Hit[];
  totalHits?: number;
  elapsedMs?: number;
  searched?: Array<{ path: string; name: string }>;
  skipped?: Array<{ path: string; name: string; reason: string; standby?: boolean }>;
  header?: string;
  hint?: string;
}

export interface VaultRow {
  path: string;
  name: string;
  model?: string | null;
  plannedModel?: string | null;
  missing?: boolean;
  standby?: boolean;
  standbyNote?: string;
  hint?: string;
  indexed?: boolean;
  notes?: number | null;
  notesSkipped?: { empty: number; nestedRepos: number };
  index?: { coveragePercent: number | null; files: number | null; filesTotal: number | null; entities: number | null; stale: boolean } | null;
}

export interface KbStatusResult {
  status: string;
  configured: boolean;
  vaults?: VaultRow[];
  totals?: { vaults: number; standby: number; indexed: number; stale: number; missing: number; notes: number };
  zg: { installed: boolean; enabled: boolean; version: string | null };
  defaultModel?: string;
  hint?: string | null;
  storePath?: string;
}

export interface CrawlSource {
  name: string;
  url: string;
  kind: string;
  engine: string;
  pages: number;
  failed: number;
  include: string;
  max: number;
  dir: string;
  lastRunAt: unknown;
  registered: boolean;
}

export interface CrawlListResult {
  status: string;
  count: number;
  sources: CrawlSource[];
}

export interface PipelineStep {
  id: string;
  status: string;
  note?: string;
  error?: string;
  result?: unknown;
}

export interface PipelineResult {
  status: string;
  steps: PipelineStep[];
  elapsedMs: number;
  hint: string;
}

export interface ObsidianDoc {
  key: string;
  rel: string;
  path: string | null;
  exists: boolean;
}

export interface ObsidianConfig {
  status: string;
  configured: boolean;
  source: string | null;
  vault: string | null;
  config?: { vault: string; docs: Record<string, string> };
  docs?: ObsidianDoc[];
  hasObsidianMarker?: boolean;
  hints?: string[];
}

export interface ObsidianProject {
  name: string;
  rel: string;
  docs: number;
  base: string | null;
  projectPath: string | null;
  updatedAt: string | null;
  unresolved: number;
  documents: Array<{ file: string; title: string }>;
}

export interface ObsidianProjects {
  status: string;
  configured: boolean;
  root?: string;
  count?: number;
  projects?: ObsidianProject[];
  hints?: string[];
}

/** 下载类接口（导出 zip）：拿 blob 交给浏览器另存。 */
export { api };
