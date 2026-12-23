// vault 文件系统基元：列目录、读写、移动、删除（默认移入 .trash）。
// 分层位置：core（零业务语义——不认双链 / RPress，只认相对路径与字节）。
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { assertSafeRelPath } from './paths.js';
import { ATTACHMENT_EXTS } from './obsidian-links.js';
import { badInput, conflict, notFound } from './errors/index.js';

export interface ResolvedRel {
  rel: string;
  abs: string;
}

/** 这些目录整棵不进目录树（配置 / 回收站 / 索引 / 依赖）。 */
export const TREE_SKIP_DIRS = new Set([
  '.obsidian', '.trash', '.git', '.zvec-grep', '.claude', 'node_modules',
]);

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/** 相对路径 → 绝对路径，并保证落点仍在 vault 内（.. / 绝对路径 / 盘符一律拒绝）。 */
export function resolveInside(
  vault: string,
  rel: unknown,
  { label = '路径', allowRoot = false }: { label?: string; allowRoot?: boolean } = {},
): ResolvedRel {
  const raw = String(rel ?? '').replace(/\\/g, '/').trim();
  if (!raw || raw === '.') {
    if (!allowRoot) throw badInput(`${label}不能为空`);
    return { rel: '', abs: resolve(vault) };
  }
  const safe = assertSafeRelPath(raw, { label });
  const abs = resolve(vault, safe);
  const back = relative(resolve(vault), abs);
  if (!back || back.startsWith('..') || isAbsolute(back)) throw badInput(`非法 ${label}: ${rel}`);
  return { rel: safe, abs };
}

export type VaultEntryKind = 'dir' | 'note' | 'attachment' | 'other';

export interface VaultFsEntry {
  name: string;
  path: string;
  kind: VaultEntryKind;
  ext: string;
  size: number | null;
  mtime: string | null;
  childCount: number | null;
}

export async function listVaultDir(
  vault: string,
  relDir = '',
  { all = false }: { all?: boolean } = {},
): Promise<VaultFsEntry[]> {
  const dir = relDir
    ? resolveInside(vault, relDir, { label: '目录路径' })
    : { rel: '', abs: resolve(vault) };
  let raw;
  try {
    raw = await fsp.readdir(dir.abs, { withFileTypes: true });
  } catch {
    throw notFound(`目录不存在: ${dir.rel || '/'}`);
  }

  const out: VaultFsEntry[] = [];
  for (const e of raw) {
    if (!all && e.name.startsWith('.')) continue;
    if (e.isDirectory() && TREE_SKIP_DIRS.has(e.name)) continue;

    const childRel = dir.rel ? `${dir.rel}/${e.name}` : e.name;
    const abs = join(dir.abs, e.name);
    let size: number | null = null;
    let mtime: string | null = null;
    try {
      const st = await fsp.stat(abs);
      mtime = st.mtime.toISOString();
      if (e.isFile()) size = st.size;
    } catch {
      // 列目录期间被删：仍列出来，详情留空（下一次刷新就消失）。
    }

    let childCount: number | null = null;
    if (e.isDirectory()) {
      try {
        childCount = (await fsp.readdir(abs)).filter((n) => all || !n.startsWith('.')).length;
      } catch {
        childCount = null;
      }
    }

    const ext = e.isDirectory() ? '' : extname(e.name).toLowerCase();
    const kind: VaultEntryKind = e.isDirectory()
      ? 'dir'
      : e.name.toLowerCase().endsWith('.md')
        ? 'note'
        : (ATTACHMENT_EXTS as readonly string[]).includes(ext)
          ? 'attachment'
          : 'other';

    out.push({ name: e.name, path: childRel, kind, ext, size, mtime, childCount });
  }

  out.sort(
    (a, b) =>
      (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || a.name.localeCompare(b.name),
  );
  return out;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.zip': 'application/zip',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export function mimeOf(ext: string): string {
  return MIME[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

export async function readBytes(abs: string): Promise<Buffer> {
  return fsp.readFile(abs);
}

export async function writeTextFile(abs: string, text: string): Promise<void> {
  await fsp.mkdir(dirname(abs), { recursive: true });
  await fsp.writeFile(abs, text, 'utf8');
}

export async function writeBytesFile(abs: string, buf: Uint8Array): Promise<void> {
  await fsp.mkdir(dirname(abs), { recursive: true });
  await fsp.writeFile(abs, buf);
}

export async function moveEntry(
  src: string,
  dest: string,
  { overwrite = false }: { overwrite?: boolean } = {},
): Promise<void> {
  await fsp.mkdir(dirname(dest), { recursive: true });
  if (existsSync(dest)) {
    if (!overwrite) throw conflict(`目标已存在: ${dest}`);
    await fsp.rm(dest, { recursive: true, force: true });
  }
  await fsp.rename(src, dest);
}

export async function trashEntry(vault: string, abs: string): Promise<string> {
  const trash = join(vault, '.trash');
  await fsp.mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const name = abs.replace(/\\/g, '/').split('/').pop() || 'entry';
  let dest = join(trash, `kn-${stamp}-${name}`);
  for (let i = 2; existsSync(dest); i += 1) dest = join(trash, `kn-${stamp}-${i}-${name}`);
  await fsp.rename(abs, dest);
  return dest;
}
