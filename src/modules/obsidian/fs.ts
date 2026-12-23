// obsidian 域：文件系统能力（目录树 / 正文 CRUD / 附件读写）。
// 业务层只做「vault 定位 + 结果形状」；路径安全与落盘基元在 core/vault-fs.ts。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { badInput, conflict, notFound } from '../../core/errors/index.js';
import { loadStore } from '../../core/store.js';
import { VAULT_ENV, assertSafeRelPath } from '../../core/paths.js';
import { decodeVaultFile } from '../../core/obsidian-links.js';
import {
  listVaultDir,
  mimeOf,
  moveEntry,
  readBytes,
  resolveInside,
  sha256Hex,
  trashEntry,
  writeTextFile,
} from '../../core/vault-fs.js';
import { isDir, resolveVault } from './base.js';

export interface VaultCandidate {
  path: string;
  name: string;
  source: 'store' | 'kb' | 'env';
  isObsidian: boolean;
  current: boolean;
}

/** 所有可选的 vault：配置里的 + kb 登记库 + 环境变量（按路径去重）。 */
export async function vaults({ flagVault }: { flagVault?: string } = {}) {
  const store = await loadStore();
  const current = (await resolveVault({ flagVault })).vault;
  const seen = new Set<string>();
  const rows: VaultCandidate[] = [];

  const push = (p: unknown, source: VaultCandidate['source']): void => {
    const abs = resolve(String(p || ''));
    if (!abs || !isDir(abs) || seen.has(abs.toLowerCase())) return;
    seen.add(abs.toLowerCase());
    rows.push({
      path: abs,
      name: basename(abs),
      source,
      isObsidian: existsSync(join(abs, '.obsidian')),
      current: !!current && resolve(current).toLowerCase() === abs.toLowerCase(),
    });
  };

  if (store.obsidian?.vault) push(store.obsidian.vault, 'store');
  for (const v of (store.kb && store.kb.vaults) || []) push(v.path, 'kb');
  if (process.env[VAULT_ENV]) push(process.env[VAULT_ENV], 'env');

  return {
    status: 'ok',
    configured: !!current,
    vault: current,
    count: rows.length,
    vaults: rows,
    ...(rows.length ? {} : { hints: ['还没有可选的 vault —— nx-kn obsidian set vault=<绝对路径>'] }),
  };
}

async function requireVault(flagVault?: string): Promise<string> {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) throw badInput('vault 未设置 —— 先跑 nx-kn obsidian set vault=<绝对路径>');
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);
  return vault;
}

export async function tree({
  dir,
  all = false,
  flagVault,
}: { dir?: string; all?: boolean; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const rel = dir ? String(dir).replace(/\\/g, '/') : '';
  const entries = await listVaultDir(vault, rel, { all });
  return { status: 'ok', configured: true, vault, dir: rel, count: entries.length, entries };
}

function assertNotePath(rel: string): void {
  if (!/\.md$/i.test(rel)) throw badInput(`笔记路径必须以 .md 结尾: ${rel}`);
}

export async function note({ file, flagVault }: { file?: string; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const rel = assertSafeRelPath(file, { label: '笔记路径' });
  assertNotePath(rel);
  const abs = join(vault, rel);
  if (!existsSync(abs)) throw notFound(`笔记不存在: ${rel}`);
  const text = decodeVaultFile(await readBytes(abs));
  return {
    status: 'ok',
    configured: true,
    vault,
    file: rel,
    path: abs,
    total: text.split('\n').length,
    bytes: Buffer.byteLength(text, 'utf8'),
    content: text,
    sha256: sha256Hex(text),
  };
}

export async function write({
  file,
  content,
  expectedSha256,
  flagVault,
}: { file?: string; content?: string; expectedSha256?: string; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const rel = assertSafeRelPath(file, { label: '笔记路径' });
  assertNotePath(rel);
  const abs = join(vault, rel);
  const existed = existsSync(abs);
  if (existed && !(await fsp.stat(abs)).isFile()) throw conflict(`目标是目录而不是文件: ${rel}`);
  if (expectedSha256 !== undefined && String(expectedSha256) !== '') {
    if (!existed) throw conflict(`文件已被删除（${rel}）——刷新后再保存，或按新建重新写入`);
    const current = decodeVaultFile(await readBytes(abs));
    if (sha256Hex(current) !== String(expectedSha256)) {
      throw conflict(`文件已被其他进程修改（${rel}）——刷新后再保存，避免覆盖别人的改动`);
    }
  }
  const text = String(content ?? '');
  await writeTextFile(abs, text);
  return {
    status: 'ok',
    configured: true,
    vault,
    file: rel,
    path: abs,
    created: !existed,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256Hex(text),
    total: text.split('\n').length,
  };
}

export async function mkdir({ dir, flagVault }: { dir?: string; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const rel = assertSafeRelPath(dir, { label: '目录路径' });
  const abs = join(vault, rel);
  const existed = existsSync(abs);
  await fsp.mkdir(abs, { recursive: true });
  return { status: 'ok', configured: true, vault, dir: rel, path: abs, created: !existed };
}

export async function move({
  from,
  to,
  overwrite = false,
  flagVault,
}: { from?: string; to?: string; overwrite?: boolean; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const src = resolveInside(vault, from, { label: '原路径' });
  const dest = resolveInside(vault, to, { label: '目标路径' });
  if (!existsSync(src.abs)) throw notFound(`要移动的路径不存在: ${src.rel}`);
  if (src.abs === dest.abs) throw badInput('原路径与目标路径相同');
  const existed = existsSync(dest.abs);
  await moveEntry(src.abs, dest.abs, { overwrite });
  return { status: 'ok', configured: true, vault, from: src.rel, to: dest.rel, replaced: existed && !!overwrite };
}

export async function remove({
  path,
  purge = false,
  flagVault,
}: { path?: string; purge?: boolean; flagVault?: string } = {}) {
  const vault = await requireVault(flagVault);
  const target = resolveInside(vault, path, { label: '要删除的路径' });
  if (!existsSync(target.abs)) throw notFound(`要删除的路径不存在: ${target.rel}`);
  if (purge) {
    await fsp.rm(target.abs, { recursive: true, force: true });
    return { status: 'ok', configured: true, vault, path: target.rel, trashed: null, deleted: true };
  }
  const trashed = await trashEntry(vault, target.abs);
  return {
    status: 'ok',
    configured: true,
    vault,
    path: target.rel,
    trashed: trashed.replace(/\\/g, '/'),
    deleted: false,
    note: '已移入 .trash（Obsidian 里可撤销）；要永久删除加 --purge',
  };
}

export async function asset({
  file,
  flagVault,
  transport,
}: { file?: string; flagVault?: string; transport?: string } = {}): Promise<Record<string, unknown>> {
  const vault = await requireVault(flagVault);
  const target = resolveInside(vault, file, { label: '附件路径' });
  if (!existsSync(target.abs)) throw notFound(`附件不存在: ${target.rel}`);
  const buf = await readBytes(target.abs);
  const ext = extname(target.abs).toLowerCase();
  const meta = {
    status: 'ok',
    configured: true,
    vault,
    file: target.rel,
    path: target.abs,
    size: buf.length,
    mime: mimeOf(ext),
    sha256: sha256Hex(buf),
  };
  if (transport === 'http') {
    return { ...meta, download: { buffer: buf, filename: basename(target.abs), contentType: mimeOf(ext) } };
  }
  return { ...meta, note: 'CLI 下只返回路径与元信息；要取字节直接用 path' };
}
