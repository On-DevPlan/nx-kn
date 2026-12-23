// kb 域（知识库）：把**若干** Obsidian vault 当作知识库，用 zg 建索引并做混合检索；
// zg 不可用时自动回退到内置关键词检索，服务照常可用。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { loadStore, standbyVaults } from '../../core/store.js';
import {
  APP_NAME,
  VAULT_ENV,
  VAULT_EXCLUDES,
  vaultPathFromEnv,
} from '../../core/paths.js';
import { INDEX_DIR, hasIndex, indexDirOf, parseStatus, runZg } from '../../core/zg.js';

export interface VaultRow {
  path: string;
  index?: ReturnType<typeof parseStatus> | null;
  name: string;
  model?: string | null;
  plannedModel?: string | null;
  addedAt?: string | null;
  origin?: 'crawl' | 'user' | null;
  missing?: boolean;
  standby?: boolean;
  standbyBecause?: string | null;
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function assertDir(p: string, label = '知识库目录'): Promise<string> {
  let st;
  try {
    st = await fsp.stat(p);
  } catch {
    throw notFound(`${label}不存在: ${p}`);
  }
  if (!st.isDirectory()) throw badInput(`${label}不是目录: ${p}`);
  return p;
}

export async function storedVaults(): Promise<VaultRow[]> {
  const store = await loadStore();
  return (store.kb && store.kb.vaults) || [];
}

export function standbyNote(v: VaultRow, appName = APP_NAME): string {
  const src = v && v.standbyBecause ? basename(String(v.standbyBecause)) : '源库';
  return (
    `与源库 [${src}] 内容重叠（抓取产物），默认不参与检索` +
    `——要用它跑 ${appName} kb add "${v.path}"`
  );
}

export interface ResolvedVaults {
  vaults: VaultRow[];
  standby: VaultRow[];
  source: string;
}

export async function resolveVaults({ root }: { root?: string } = {}): Promise<ResolvedVaults> {
  const fromFlag = root ? resolve(String(root)) : null;
  const fromEnv = fromFlag ? null : vaultPathFromEnv();

  if (fromFlag || fromEnv) {
    const dir = fromFlag || resolve(String(fromEnv));
    await assertDir(dir);
    return {
      vaults: [{ path: dir, name: basename(dir), model: null, missing: false, standby: false }],
      standby: [],
      source: fromFlag ? 'flag' : 'env',
    };
  }

  const store = await loadStore();
  const stored = (store.kb && store.kb.vaults) || [];
  if (!stored.length) {
    throw badInput(
      `还没有添加知识库目录。先跑 ${APP_NAME} kb add <vault路径>（临时用可设环境变量 ${VAULT_ENV}，或用 --root 指定）`,
    );
  }

  const suppressed = standbyVaults(store);

  const vaults: VaultRow[] = [];
  const standby: VaultRow[] = [];
  for (const rec of stored) {
    const dir = resolve(String(rec.path));
    const because = suppressed.get(dir) || null;
    const row: VaultRow = {
      ...rec,
      path: dir,
      missing: !(await isDir(dir)),
      standby: !!because,
      standbyBecause: because,
    };
    (because ? standby : vaults).push(row);
  }
  return { vaults, standby, source: 'store' };
}

const COUNT_LIMIT = 50_000;

const ZG_IGNORED_DIRS = new Set([
  'node_modules', 'vendor', 'thirdparty', 'third_party', 'external', 'deps',
  'dist', 'build', 'out', 'target', 'coverage', 'generated', '__pycache__',
  'venv', '.venv', 'env', '.tox', '.eggs', 'Pods', '.next', '.nuxt',
  '.svelte-kit', '.turbo', '.vite', '.parcel-cache', '.cache', '.gradle',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', 'tmp', 'temp', 'logs',
  'locale', 'locales', 'translations',
]);

async function countNotes(dir: string, excludes: readonly string[]) {
  let count = 0;
  let empty = 0;
  let nestedRepos = 0;
  const stack = [dir];
  while (stack.length && count < COUNT_LIMIT) {
    const cur = stack.pop()!;
    let entries;
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (excludes.includes(e.name) || e.name === INDEX_DIR) continue;
        if (e.name.startsWith('.') || ZG_IGNORED_DIRS.has(e.name)) continue;
        const sub = join(cur, e.name);
        if (existsSync(join(sub, '.git'))) {
          nestedRepos++;
          continue;
        }
        stack.push(sub);
      } else if (e.name.endsWith('.md')) {
        const st = await fsp.stat(join(cur, e.name)).catch(() => null);
        if (!st || st.size === 0) {
          empty++;
          continue;
        }
        count++;
      }
    }
  }
  return { count, truncated: count >= COUNT_LIMIT, empty, nestedRepos };
}

export interface VaultInfo {
  vault: string;
  name: string;
  obsidian: boolean;
  notes: number;
  notesTruncated: boolean;
  notesSkipped: { empty: number; nestedRepos: number };
  indexed: boolean;
  indexPath: string;
}

export async function inspect(dir: string): Promise<VaultInfo> {
  const notes = await countNotes(dir, VAULT_EXCLUDES);
  return {
    vault: dir,
    name: basename(dir),
    obsidian: existsSync(join(dir, '.obsidian')),
    notes: notes.count,
    notesTruncated: notes.truncated,
    notesSkipped: { empty: notes.empty, nestedRepos: notes.nestedRepos },
    indexed: hasIndex(dir),
    indexPath: indexDirOf(dir),
  };
}

export async function indexStatus(dir: string): Promise<ReturnType<typeof parseStatus> | null> {
  if (!hasIndex(dir)) return null;
  const r = await runZg(['status', dir, '--mode', 'direct'], { timeoutMs: 60_000 });
  if (!r.ok) return null;
  return parseStatus(r.stdout);
}

export async function listRows(): Promise<VaultRow[]> {
  const store = await loadStore();
  const stored = (store.kb && store.kb.vaults) || [];
  const suppressed = standbyVaults(store);
  const out: VaultRow[] = [];
  for (const rec of stored) {
    const dir = resolve(String(rec.path));
    const because = suppressed.get(dir) || null;
    if (!(await isDir(dir))) {
      out.push({
        path: dir,
        name: rec.name || basename(dir),
        model: rec.model || null,
        missing: true,
        standby: !!because,
        standbyBecause: because,
      });
      continue;
    }
    const info = await inspect(dir);
    const idx = hasIndex(dir) ? await indexStatus(dir) : null;
    out.push({
      ...info,
      path: dir,
      name: rec.name || basename(dir),
      model: (idx && idx.embedding && idx.embedding.model) || null,
      plannedModel: rec.model || null,
      index: idx,
      standby: !!because,
      standbyBecause: because,
    });
  }
  return [...out.filter((v) => !v.standby), ...out.filter((v) => v.standby)];
}
