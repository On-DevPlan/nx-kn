// obsidian 域：vault 定位、规范文档登记、get/set/spec/read 与通用工具。
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { loadStore, mutateStore } from '../../core/store.js';
import {
  APP_NAME,
  OBSIDIAN_VAULT_ENV,
  assertSafeRelPath,
  obsidianVaultFromEnv,
} from '../../core/paths.js';
import { findVaultRoot, formatLocalTimestamp, readVaultText } from '../../core/obsidian-links.js';

export const OBSIDIAN_KEYS = ['vault'];
export const OBSIDIAN_DOCS_PREFIX = 'docs.';
export const VERSION = (
  JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;
export const DOC_KEY_RE = /^[A-Za-z0-9_-]+$/;
export const PROJECT_NAME_FLAG = '--project-name';
export const EXPORT_FORMAT = 'nx-kn/projects';
export const EXPORT_VERSION = 1;
export const MANIFEST_NAME = 'manifest.json';

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function uniqueOutPath(abs: string): string {
  if (!existsSync(abs)) return abs;
  const dot = abs.lastIndexOf('.');
  const stem = dot > 0 ? abs.slice(0, dot) : abs;
  const ext = dot > 0 ? abs.slice(dot) : '';
  for (let i = 2; i < 100; i++) {
    const cand = `${stem}-${i}${ext}`;
    if (!existsSync(cand)) return cand;
  }
  return abs;
}

export function exportFilename(names: string[], all: boolean): string {
  const ts = formatLocalTimestamp();
  const stamp = `${ts.slice(0, 10).replace(/-/g, '')}-${ts.slice(11, 19).replace(/:/g, '')}`;
  const part = all ? 'all' : names.join('+');
  const safe = part.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'projects';
  return `kn-${safe}-${stamp}.zip`;
}

export async function resolveVault({ flagVault }: { flagVault?: string } = {}) {
  const store = await loadStore();
  const config = store.obsidian || { vault: '', docs: {} };

  if (flagVault) return { vault: resolve(String(flagVault)), source: 'flag', config };
  if (config.vault) return { vault: resolve(config.vault), source: 'store', config };

  const fromEnv = obsidianVaultFromEnv();
  if (fromEnv) return { vault: resolve(fromEnv), source: 'env', config };

  for (const v of (store.kb && store.kb.vaults) || []) {
    if (!v || !v.path) continue;
    const p = resolve(String(v.path));
    if (existsSync(join(p, '.obsidian'))) return { vault: p, source: 'kb', config };
  }

  const walked = findVaultRoot(process.cwd());
  if (walked) return { vault: walked, source: 'cwd', config };

  return { vault: null as string | null, source: null as string | null, config };
}

function docsOf(config: { docs?: Record<string, string> }): Record<string, string> {
  const docs = (config && config.docs) || {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(docs)) {
    if (DOC_KEY_RE.test(k) && typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

async function resolveDocs(vault: string | null, config: { docs?: Record<string, string> }) {
  const docs = docsOf(config);
  const out: Array<{ key: string; rel: string; path: string | null; exists: boolean }> = [];
  for (const [key, rel] of Object.entries(docs)) {
    const abs = vault ? join(vault, rel) : null;
    out.push({ key, rel, path: abs, exists: abs ? existsSync(abs) : false });
  }
  return out;
}

export async function resolvePaths({ flagVault }: { flagVault?: string } = {}) {
  const { vault, source, config } = await resolveVault({ flagVault });
  const out: Record<string, unknown> = {
    status: 'ok',
    configured: !!vault,
    source,
    vault,
    config: { vault: config.vault || '', docs: docsOf(config) },
  };

  if (!vault) {
    out.hints = [
      `vault 未设置 —— 跑 ${APP_NAME} obsidian set vault=<vault绝对路径>`,
      `临时用可设环境变量 ${OBSIDIAN_VAULT_ENV}=<绝对路径>（原 skill 自带的 python 脚本也认它）`,
      `或先 ${APP_NAME} kb add <目录>：第一个含 .obsidian/ 的登记库会作为兜底`,
      `也可以直接站在 vault 目录里跑命令——会沿父目录找 .obsidian`,
    ];
    return out;
  }

  const vaultExists = isDir(vault);
  const hasObsidianMarker = existsSync(join(vault, '.obsidian'));
  const docs = await resolveDocs(vault, config);
  out.vaultExists = vaultExists;
  out.hasObsidianMarker = hasObsidianMarker;
  out.docs = docs;

  const hints: string[] = [];
  if (source === 'cwd') {
    hints.push(
      `vault 是从当前目录沿父目录找到的（cwd 上溯）——如果你在别的项目里跑命令，请确认这是不是你要的库；不是就用 ${APP_NAME} obsidian set vault=<路径> 登记一次`,
    );
  }
  if (!vaultExists) {
    hints.push(`vault 目录不存在: ${vault} —— 移动 / 改名后用 ${APP_NAME} obsidian set vault=<新路径> 更新`);
  } else if (!hasObsidianMarker) {
    hints.push('未发现 .obsidian/：不像 Obsidian vault');
  }
  for (const d of docs) {
    if (d.exists) continue;
    hints.push(`规范文档缺失: ${d.path} —— 把规范写进这个文件，或 ${APP_NAME} obsidian set ${OBSIDIAN_DOCS_PREFIX}${d.key}=<相对路径> 指向已有文件`);
  }
  out.hints = hints;
  return out;
}

export async function get({ flagVault }: { flagVault?: string } = {}) {
  return resolvePaths({ flagVault });
}

export async function spec({ doc, flagVault }: { doc?: string; flagVault?: string } = {}) {
  const r = await resolvePaths({ flagVault });
  if (!r.configured) return { status: 'ok', configured: false, hints: r.hints };

  const docs = r.docs as Array<{ key: string; rel: string; path: string; exists: boolean }>;
  if (!doc) {
    return {
      status: 'ok',
      configured: true,
      source: r.source,
      vault: r.vault,
      docs,
      ...(r.hints && (r.hints as string[]).length ? { hints: r.hints } : {}),
    };
  }

  const found = docs.find((d) => d.key === doc);
  if (!found) {
    const keys = docs.map((d) => d.key).join(', ') || '(无)';
    throw notFound(`规范文档未登记: ${doc}（已登记: ${keys}）—— 用 ${APP_NAME} obsidian set ${OBSIDIAN_DOCS_PREFIX}${doc}=<相对路径> 登记`);
  }
  if (!found.exists) {
    throw notFound(`规范文档不存在: ${found.path} —— 把规范写进这个文件，或改登记指向已有文件`);
  }

  const content = readVaultText(found.path);
  return {
    status: 'ok',
    configured: true,
    key: found.key,
    rel: found.rel,
    path: found.path,
    exists: true,
    bytes: Buffer.byteLength(content, 'utf8'),
    content,
  };
}

function normLineNo(v: unknown, dflt: number, max: number, label: string): number {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) {
    throw badInput(`--${label} 必须是正整数: ${v}`);
  }
  if (n > max) {
    throw badInput(`--${label} 超出范围: ${n}（全文共 ${max} 行）`);
  }
  return n;
}

export async function read({
  file,
  from,
  to,
  flagVault,
}: { file?: string; from?: number; to?: number; flagVault?: string } = {}) {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const rel = assertSafeRelPath(file, { label: '笔记路径' });
  const abs = join(vault, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    throw notFound(`笔记不存在: ${rel}（vault: ${vault}）`);
  }

  const text = readVaultText(abs);
  const all = text.split('\n');
  const total = all.length;
  const a = normLineNo(from, 1, total, 'from');
  const b = normLineNo(to, total, total, 'to');
  if (a > b) throw badInput(`行区间反了: --from ${a} > --to ${b}`);

  return {
    status: 'ok',
    configured: true,
    vault,
    file: rel,
    path: abs,
    total,
    from: a,
    to: b,
    bytes: Buffer.byteLength(text, 'utf8'),
    lines: all.slice(a - 1, b).map((t, i) => ({ n: a + i, text: t })),
  };
}

function validateDocPath(value: unknown, key: string): string {
  if (!value) return '';
  return assertSafeRelPath(value, { label: `规范文档路径（${key}）` });
}

export async function set({ patch = {} }: { patch?: Record<string, unknown> } = {}) {
  const keys = Object.keys(patch || {});
  if (!keys.length) return { status: 'ok', skipped: true, ...(await resolvePaths()) };

  const unknown = keys.filter(
    (k) => k !== 'vault' && !(k.startsWith(OBSIDIAN_DOCS_PREFIX) && DOC_KEY_RE.test(k.slice(OBSIDIAN_DOCS_PREFIX.length))),
  );
  if (unknown.length) {
    throw badInput(`未知的 obsidian 配置键: ${unknown.join(', ')}（允许: vault / ${OBSIDIAN_DOCS_PREFIX}<key>）`);
  }

  const validatedVault: { vault?: string } = {};
  const validatedDocs: Record<string, string> = {};
  for (const k of keys) {
    if (k === 'vault') {
      const v = patch[k];
      if (!v) validatedVault.vault = '';
      else {
        const abs = resolve(String(v));
        if (!isDir(abs)) throw notFound(`vault 目录不存在: ${abs}（填的是: ${v}）`);
        validatedVault.vault = abs;
      }
      continue;
    }
    const docKey = k.slice(OBSIDIAN_DOCS_PREFIX.length);
    validatedDocs[docKey] = validateDocPath(patch[k], docKey);
  }

  await mutateStore((store) => {
    const obsidian = store.obsidian || { vault: '', docs: {} };
    if (validatedVault.vault !== undefined) obsidian.vault = validatedVault.vault;
    const docs = { ...(obsidian.docs || {}) };
    for (const [k, v] of Object.entries(validatedDocs)) {
      if (v) docs[k] = v;
      else delete docs[k];
    }
    obsidian.docs = docs;
    store.obsidian = obsidian;
    return store.obsidian;
  });

  const r = await resolvePaths();
  return { status: 'ok', written: keys, ...r };
}

export { fsp };
