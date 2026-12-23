// JSON 存储：用户目录下的单一数据文件，Web 表单与 agent CLI 共同读写。
//
// 设计要点：
// - 原子写（临时文件 + rename），进程中断不会损坏数据
// - 进程内缓存 + mtime 失效检测：外部进程（如 CLI）改写后，Web 服务侧能立刻看到
// - 自己写入后主动刷新缓存 mtime，避免「自己触发自己重读」
// - 读时发现损坏：先隔离成带时间戳的备份，再按空结构继续
import fsp from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  APP_NAME,
  CRAWL_ENGINES,
  DEFAULT_CRAWL_ENGINE,
  OBSIDIAN_DEFAULT_DOCS,
  sourceDirOf,
  storePathFromEnv,
  type CrawlEngine,
} from './paths.js';
import { publish } from './events.js';

export interface Settings {
  [k: string]: unknown;
}

export interface VaultRec {
  path: string;
  name: string;
  model: string | null;
  addedAt: string | null;
  origin: 'crawl' | 'user' | null;
}

export interface CrawlSource {
  name: string;
  url: string;
  kind: 'web' | 'local';
  engine: CrawlEngine;
  enhanceLevel: number;
  agent: string | null;
  include: string;
  max: number;
  addedAt: string | null;
  lastRunAt: string | null;
  pages: number | null;
  failed: number | null;
  via: string | null;
}

export interface ObsidianConfig {
  vault: string;
  docs: Record<string, string>;
}

export interface StoreState {
  version: number;
  settings: Settings;
  kb: { vaults: VaultRec[] };
  crawl: { sources: CrawlSource[] };
  obsidian: ObsidianConfig;
  [k: string]: unknown;
}

export function initialState(): StoreState {
  return {
    version: 1,
    settings: {},
    kb: { vaults: [] },
    crawl: { sources: [] },
    obsidian: {
      vault: '',
      docs: { ...OBSIDIAN_DEFAULT_DOCS },
    },
  };
}

let cache: StoreState | null = null;
let cacheMtime = -1;

export interface StoreRecovery {
  path: string;
  backup: string;
  at: string;
  reason: string;
}

let lastRecovery: StoreRecovery | null = null;

export function storeRecovery(): StoreRecovery | null {
  return lastRecovery;
}

export function newId(prefix: string): string {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

async function quarantine(p: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const backup = `${p}.corrupt-${stamp}`;
  try {
    await fsp.rename(p, backup);
    return backup;
  } catch {
    try {
      await fsp.copyFile(p, backup);
      return backup;
    } catch {
      return '(备份失败——请立刻手动复制这个文件)';
    }
  }
}

export async function loadStore(explicitPath?: string): Promise<StoreState> {
  const p = explicitPath || storePathFromEnv();

  let st;
  try {
    st = await fsp.stat(p);
  } catch {
    cache = normalize(null);
    cacheMtime = -1;
    return cache;
  }

  if (cache && cacheMtime === st.mtimeMs) return cache;

  let raw: string;
  try {
    raw = await fsp.readFile(p, 'utf8');
  } catch (err) {
    const e = err as { code?: string; message?: string };
    throw new Error(`存储文件读不出来: ${p}（${e.code || e.message || err}）`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const backup = await quarantine(p);
    lastRecovery = {
      path: p,
      backup,
      at: new Date().toISOString(),
      reason: String((err as { message?: string })?.message || err),
    };
    console.error(
      '[nx-kn] 存储文件不是合法 JSON，已留备份并按空结构继续：\n' +
        `  原文件 ${p}\n` +
        `  备份   ${backup}\n` +
        `  原因   ${lastRecovery.reason}\n` +
        `  要恢复：确认备份内容无误后，把它改回上面的原文件路径（${APP_NAME} health 也会报这一条）。`,
    );
    cache = normalize(null);
    cacheMtime = -1;
    return cache;
  }

  cache = normalize(parsed);
  cacheMtime = st.mtimeMs;
  return cache;
}

export async function saveStore(next: unknown, explicitPath?: string): Promise<StoreState> {
  const p = explicitPath || storePathFromEnv();
  const data = normalize(next);
  await fsp.mkdir(dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fsp.rename(tmp, p);
  cache = data;
  try {
    cacheMtime = (await fsp.stat(p)).mtimeMs;
  } catch {
    cacheMtime = -1;
  }
  publish('store');
  return data;
}

export async function mutateStore<T>(
  fn: (s: StoreState) => T,
  explicitPath?: string,
): Promise<T | StoreState> {
  const cur = structuredClone(await loadStore(explicitPath));
  const result = fn(cur);
  await saveStore(cur, explicitPath);
  return result === undefined ? cur : result;
}

export function normalize(data: unknown): StoreState {
  const base = initialState();
  if (!data || typeof data !== 'object') return base;
  const d = data as Record<string, unknown>;

  base.version = (d.version as number) ?? base.version;
  if (base.settings && typeof base.settings === 'object') {
    base.settings = { ...base.settings, ...((d.settings as Settings) || {}) };
  }

  for (const [k, v] of Object.entries(d)) {
    if (k === 'version' || k === 'settings' || k === 'kb' || k === 'crawl' || k === 'obsidian') continue;
    if (Array.isArray(v)) {
      base[k] = v;
    } else if (v && typeof v === 'object') {
      base[k] = { ...((base[k] as object) || {}), ...(v as object) };
    } else {
      base[k] = v;
    }
  }

  base.kb = normalizeKb(d.kb);
  base.crawl = normalizeCrawl(d.crawl);
  base.obsidian = normalizeObsidian(d.obsidian);
  return base;
}

export function normalizeObsidian(raw: unknown): ObsidianConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown): string =>
    typeof v === 'string' && v.trim() ? v.trim().replace(/\\/g, '/') : '';

  const vault = typeof src.vault === 'string' ? src.vault.trim() : '';

  const docs: Record<string, string> = {};
  const hasRegistry = src.docs && typeof src.docs === 'object' && !Array.isArray(src.docs);

  if (hasRegistry) {
    for (const [k, v] of Object.entries(src.docs as Record<string, unknown>)) {
      const p = str(v);
      if (k && p) docs[k] = p;
    }
  } else {
    const specDir = str(src.specDir) || 'nx-kn';
    const joinDoc = (name: string): string => {
      const doc = str(src[name]);
      if (!doc) return '';
      return specDir ? `${specDir}/${doc}` : doc;
    };
    const content = joinDoc('contentDoc');
    const questionnaire = joinDoc('questionnaireDoc');
    for (const [k, v] of Object.entries(OBSIDIAN_DEFAULT_DOCS)) {
      docs[k] = (k === 'content' && content) || (k === 'questionnaire' && questionnaire) || v;
    }
  }

  return { vault, docs };
}

export function normalizeKb(raw: unknown): { vaults: VaultRec[] } {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: { vaults: VaultRec[] } = { vaults: [] };
  const seen = new Set<string>();

  const push = (rec: VaultRec | null): void => {
    if (!rec || seen.has(rec.path)) return;
    seen.add(rec.path);
    out.vaults.push(rec);
  };

  if (Array.isArray(src.vaults)) {
    for (const v of src.vaults) push(normalizeVault(v));
  }
  if (typeof src.vault === 'string' && src.vault.trim()) {
    push(normalizeVault({ path: src.vault }));
  }
  return out;
}

function normalizeVault(v: unknown): VaultRec | null {
  const path = typeof v === 'string' ? v : v && (v as { path?: unknown }).path;
  if (typeof path !== 'string' || !path.trim()) return null;
  const obj = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    path: String(path),
    name: obj.name ? String(obj.name) : displayNameOf(String(path)),
    model: obj.model ? String(obj.model) : null,
    addedAt: obj.addedAt ? String(obj.addedAt) : null,
    origin: obj.origin === 'crawl' || obj.origin === 'user' ? obj.origin : null,
  };
}

function displayNameOf(p: string): string {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1]! : String(p);
}

function normalizeSource(s: unknown): CrawlSource | null {
  if (!s || typeof s !== 'object') return null;
  const obj = s as Record<string, unknown>;
  const name = obj.name ? String(obj.name) : null;
  const url = obj.url ? String(obj.url) : null;
  if (!name || !url) return null;
  const max = Number(obj.max);
  const engine: CrawlEngine = (CRAWL_ENGINES as readonly string[]).includes(String(obj.engine))
    ? (String(obj.engine) as CrawlEngine)
    : DEFAULT_CRAWL_ENGINE;
  const level = Number(obj.enhanceLevel);
  return {
    name,
    url,
    kind: obj.kind === 'local' ? 'local' : 'web',
    engine,
    enhanceLevel: Number.isInteger(level) && level >= 0 && level <= 3 ? level : 0,
    agent: obj.agent ? String(obj.agent) : null,
    include: obj.include ? String(obj.include) : '**',
    max: Number.isFinite(max) && max > 0 ? Math.floor(max) : 200,
    addedAt: obj.addedAt ? String(obj.addedAt) : null,
    lastRunAt: obj.lastRunAt ? String(obj.lastRunAt) : null,
    pages: Number.isFinite(Number(obj.pages)) ? Number(obj.pages) : null,
    failed: Number.isFinite(Number(obj.failed)) ? Number(obj.failed) : null,
    via: obj.via ? String(obj.via) : null,
  };
}

export function normalizeCrawl(raw: unknown): { sources: CrawlSource[] } {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: { sources: CrawlSource[] } = { sources: [] };
  const seen = new Set<string>();
  if (Array.isArray(src.sources)) {
    for (const s of src.sources) {
      const rec = normalizeSource(s);
      if (!rec || seen.has(rec.name)) continue;
      seen.add(rec.name);
      out.sources.push(rec);
    }
  }
  return out;
}

export function crawlProductVaults(store: StoreState): Map<string, string> {
  const vaults = (store && store.kb && store.kb.vaults) || [];
  const sources = (store && store.crawl && store.crawl.sources) || [];
  const known = new Set(vaults.map((v) => resolve(String(v.path))));

  const out = new Map<string, string>();
  for (const s of sources) {
    if (!s || !s.name || !s.url) continue;
    const product = resolve(sourceDirOf(s.name));
    if (!known.has(product)) continue;
    const src = resolve(String(s.url));
    if (src === product) continue;
    if (!known.has(src)) continue;
    out.set(product, src);
  }
  return out;
}

export function standbyVaults(store: StoreState): Map<string, string> {
  const lineage = crawlProductVaults(store);
  const out = new Map<string, string>();
  for (const v of (store && store.kb && store.kb.vaults) || []) {
    if (v.origin === 'user') continue;
    const key = resolve(String(v.path));
    if (lineage.has(key)) out.set(key, lineage.get(key)!);
  }
  return out;
}

/** 全项目共享的存储单例（JsonStore 类，见下方）。 */
export function clearCache(): void {
  cache = null;
  cacheMtime = -1;
  lastRecovery = null;
}

export const store = {
  load: (p?: string) => loadStore(p),
  save: (next: unknown, p?: string) => saveStore(next, p),
  mutate: <T>(fn: (s: StoreState) => T, p?: string) => mutateStore(fn, p),
  clearCache,
  storeRecovery,
};

export type JsonStore = typeof store;
