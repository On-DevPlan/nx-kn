// crawl 域：源管理（add / ensureSource / list / remove）。
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { badInput, conflict, notFound } from '../../core/errors/index.js';
import { loadStore, mutateStore } from '../../core/store.js';
import {
  APP_NAME,
  CRAWL_ENGINES,
  CRAWL_MANIFEST,
  DEFAULT_CRAWL_ENGINE,
  assertSafeName,
  crawlDelayMs,
  sourceDirOf,
  type CrawlEngine,
} from '../../core/paths.js';
import { normalizeUrl } from '../../core/web.js';

export const ENGINES = CRAWL_ENGINES;
export const DEFAULT_ENGINE = DEFAULT_CRAWL_ENGINE;
export const ENGINE_SS = 'skill-seekers';

const DEFAULT_MAX = 200;

export function sha256(s: string | Buffer): string {
  return createHash('sha256').update(s).digest('hex');
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function toLocalDir(p: string): Promise<string | null> {
  try {
    const st = await fsp.stat(p);
    return st.isDirectory() ? p : null;
  } catch {
    return null;
  }
}

export function deriveName(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'site';
  }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const seg = u.pathname.split('/').filter(Boolean)[0] || '';
  const usableSeg = seg && !/\.(html?|php|aspx?)$/i.test(seg) ? '-' + seg : '';
  const base = (host + usableSeg)
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+/, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60);
  return base || 'site';
}

export function deriveLocalName(path: string): string {
  const parts = String(path).split(/[\\/]+/).filter(Boolean);
  const last = parts.length ? parts[parts.length - 1]! : String(path);
  const base = last
    .replace(/[^A-Za-z0-9一-龥._-]+/g, '-')
    .replace(/^[-.]+/, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60);
  return base || 'local-dir';
}

export function yamlScalar(v: unknown): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '""';
  if (/^[A-Za-z0-9一-龥][^:#"'\n]*$/.test(s)) return s;
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function firstHeading(md: unknown): string | null {
  const m = String(md || '').match(/^\s*#\s+(.+?)\s*$/m);
  return m ? m[1]!.trim() : null;
}

export async function readManifest(dir: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await fsp.readFile(`${dir}/${CRAWL_MANIFEST}`, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function writeManifest(dir: string, data: unknown): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  const p = `${dir}/${CRAWL_MANIFEST}`;
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fsp.rename(tmp, p);
}

export async function pruneEmptyDirs(start: string, stopAt: string): Promise<void> {
  const root = resolve(stopAt);
  let cur = resolve(start);
  while (cur !== root) {
    const rel = relative(root, cur);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return;
    try {
      if ((await fsp.readdir(cur)).length) return;
      await fsp.rmdir(cur);
    } catch {
      return;
    }
    const up = dirname(cur);
    if (up === cur) return;
    cur = up;
  }
}

export async function pruneStalePages(
  dir: string,
  prevManifest: Record<string, unknown> | null,
  fresh: Set<string>,
): Promise<string[]> {
  const candidates = new Set<string>();
  const pages = (prevManifest && prevManifest.pages) as Record<string, { file?: string }> | undefined;
  for (const rec of Object.values(pages || {})) {
    if (rec && rec.file) candidates.add(String(rec.file));
  }

  const removed: string[] = [];
  for (const rel of candidates) {
    if (fresh.has(rel)) continue;
    if (!/\.md$/i.test(rel)) continue;
    const abs = resolve(dir, rel);
    const back = relative(dir, abs);
    if (!back || back.startsWith('..') || isAbsolute(back)) continue;
    try {
      await fsp.rm(abs, { force: true });
    } catch {
      continue;
    }
    removed.push(rel);
    await pruneEmptyDirs(dirname(abs), dir);
  }
  return removed;
}

export async function storedSources() {
  const store = await loadStore();
  return (store.crawl && store.crawl.sources) || [];
}

export interface AddSourceInput {
  url?: string;
  name?: string;
  include?: string;
  max?: number;
  engine?: string;
  enhanceLevel?: number;
  agent?: string;
}

export async function add({
  url,
  name,
  include,
  max,
  engine,
  enhanceLevel,
  agent,
}: AddSourceInput = {}) {
  if (!url) {
    throw badInput(
      `用法: ${APP_NAME} crawl add <url或本地目录> [--name <名>] [--engine <${ENGINES.join('|')}>] ` +
        `[--enhance-level <0-3>] [--agent <名>] [--match <glob>] [--max <n>]`,
    );
  }

  const rawUrl = String(url);
  const localDir = await toLocalDir(rawUrl);
  const abs = localDir ? resolve(localDir) : normalizeUrl(rawUrl);
  if (!abs) {
    throw badInput(`不是合法的 http(s) 地址，也不是存在的本地目录: ${url}`);
  }

  const nm = name ? String(name) : localDir ? deriveLocalName(abs) : deriveName(abs);
  assertSafeName(nm, '采集源名');

  const eng: string =
    engine === undefined || engine === null || engine === '' ? DEFAULT_ENGINE : String(engine);
  if (!(ENGINES as readonly string[]).includes(eng)) {
    throw badInput(`--engine 只能是 ${ENGINES.join(' | ')}，收到: ${engine}`);
  }
  if (localDir && eng !== ENGINE_SS) {
    throw badInput(
      `本地目录源只支持 skill-seekers 引擎（收到 --engine ${eng}）——` +
        `内置 Node 引擎只抓 http(s) 页面，整理不了本地文件`,
    );
  }

  const lvl =
    enhanceLevel === undefined || enhanceLevel === null || Number.isNaN(Number(enhanceLevel))
      ? 0
      : Number(enhanceLevel);
  if (!Number.isInteger(lvl) || lvl < 0 || lvl > 3) {
    throw badInput(`--enhance-level 只能是 0~3 的整数，收到: ${enhanceLevel}`);
  }
  const ag = agent ? String(agent) : null;

  const inc = include ? String(include) : '**';
  const mx = max === undefined || max === null ? DEFAULT_MAX : Number(max);
  if (!Number.isFinite(mx) || mx <= 0) throw badInput(`--max 必须是正整数，收到: ${max}`);

  const before = await storedSources();
  const dupName = before.find((s) => s.name === nm);
  if (dupName) {
    throw conflict(`已存在名为 ${nm} 的采集源（${dupName.url}）—— 换 --name，或先 ${APP_NAME} crawl remove ${nm}`);
  }
  const dupUrl = before.find((s) => s.url === abs);
  if (dupUrl) {
    throw conflict(`这个地址已有采集源：${dupUrl.name}（${dupUrl.url}）—— 要重抓跑 ${APP_NAME} crawl run --name ${dupUrl.name}`);
  }

  const dir = sourceDirOf(nm);
  await fsp.mkdir(dir, { recursive: true });
  await writeManifest(dir, {
    name: nm,
    url: abs,
    kind: localDir ? 'local' : 'web',
    engine: eng,
    enhanceLevel: lvl,
    agent: ag,
    include: inc,
    max: mx,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    via: null,
    pages: {},
  });

  await mutateStore((store) => {
    store.crawl.sources.push({
      name: nm,
      url: abs,
      kind: localDir ? 'local' : 'web',
      engine: eng as CrawlEngine,
      enhanceLevel: lvl,
      agent: ag,
      include: inc,
      max: mx,
      addedAt: new Date().toISOString(),
      lastRunAt: null,
      pages: null,
      failed: null,
      via: null,
    });
    return store.crawl.sources;
  });

  return {
    status: 'ok',
    name: nm,
    url: abs,
    kind: localDir ? 'local' : 'web',
    engine: eng,
    enhanceLevel: lvl,
    agent: ag,
    dir,
    include: inc,
    max: mx,
    count: (await storedSources()).length,
    hint: localDir
      ? `跑 ${APP_NAME} crawl run --name ${nm} 开始整理（skill-seekers）`
      : `跑 ${APP_NAME} crawl run --name ${nm} 开始抓取`,
  };
}

export async function ensureSource(input: AddSourceInput & { url?: string }) {
  if (!input.url) throw badInput(`用法: ${APP_NAME} pipeline <目录或URL>（或先 crawl add 登记）`);
  const raw = String(input.url);
  const localDir = await toLocalDir(raw);
  const abs = localDir ? resolve(localDir) : normalizeUrl(raw);
  if (!abs) throw badInput(`不是合法的 http(s) 地址，也不是存在的本地目录: ${input.url}`);
  const hit = (await storedSources()).find((s) => s.url === abs);
  if (hit) {
    return { name: hit.name, url: hit.url, kind: hit.kind === 'local' ? 'local' : 'web', engine: hit.engine, added: false };
  }
  const r = await add({ ...input, url: raw });
  return { name: r.name, url: r.url, kind: r.kind, engine: r.engine, added: true };
}

export async function list() {
  const store = await loadStore();
  const sources = (store.crawl && store.crawl.sources) || [];
  const vaults = (store.kb && store.kb.vaults) || [];

  const rows = [];
  for (const s of sources) {
    const dir = sourceDirOf(s.name);
    const exists = await isDir(dir);
    const manifest = exists ? await readManifest(dir) : null;
    const pageCount = manifest && manifest.pages ? Object.keys(manifest.pages).length : null;
    rows.push({
      name: s.name,
      url: s.url,
      kind: s.kind === 'local' ? 'local' : 'web',
      engine: (ENGINES as readonly string[]).includes(String(s.engine)) ? s.engine : DEFAULT_ENGINE,
      enhanceLevel: Number.isInteger(s.enhanceLevel) ? s.enhanceLevel : 0,
      agent: s.agent || null,
      dir,
      include: s.include,
      max: s.max,
      exists,
      pages: pageCount != null ? pageCount : s.pages ?? 0,
      failed: s.failed ?? 0,
      via: s.via || null,
      lastRunAt: s.lastRunAt || (manifest && manifest.updatedAt) || null,
      registered: vaults.some((v) => resolve(String(v.path)) === resolve(dir)),
    });
  }
  return { status: 'ok', count: rows.length, sources: rows };
}

export async function remove({ name, purge = false }: { name?: string; purge?: boolean } = {}) {
  if (!name) throw badInput(`用法: ${APP_NAME} crawl remove <name> [--purge]`);
  const sources = await storedSources();
  const hit = sources.find((s) => s.name === String(name));
  if (!hit) throw notFound(`没有名为 ${name} 的采集源`);

  const dir = sourceDirOf(hit.name);

  await mutateStore((store) => {
    store.crawl.sources = store.crawl.sources.filter((s) => s.name !== hit.name);
    if (purge) {
      store.kb.vaults = store.kb.vaults.filter((v) => resolve(String(v.path)) !== resolve(dir));
    }
    return store.crawl.sources;
  });

  let purged: string | null = null;
  if (purge) {
    await fsp.rm(dir, { recursive: true, force: true });
    purged = dir;
  }

  return {
    status: 'ok',
    removed: hit.name,
    dir,
    purged,
    count: (await storedSources()).length,
    note: purge
      ? `已删除 ${dir}（含抓取文件与 zg 索引），并从知识库列表移除`
      : `采集文件与索引仍留在 ${dir}（它同时还是一个知识库；要连文件一起删，加 --purge）`,
  };
}

export { crawlDelayMs };
