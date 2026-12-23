// obsidian 域：项目导出 / 导入 zip（manifest 为唯一权威，sha256 逐文件校验）。
import fsp from 'node:fs/promises';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { APP_NAME, assertSafeName, assertSafeRelPath, dataDirFromEnv } from '../../core/paths.js';
import { formatLocalTimestamp, pythonTrim, readVaultText } from '../../core/obsidian-links.js';
import { buildZip, readZip, type ZipEntryInput } from '../../core/zip.js';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  MANIFEST_NAME,
  VERSION,
  exportFilename,
  fmtBytes,
  isDir,
  resolvePaths,
  resolveVault,
  sha256,
  uniqueOutPath,
} from './base.js';
import { projectBindingOf } from './ops.js';

function listProjectFiles(dirAbs: string, prefix = ''): string[] {
  const out: string[] = [];
  let entries;
  try {
    entries = readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listProjectFiles(join(dirAbs, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

function pickProjects(vault: string, { names, all }: { names?: string; all?: boolean }): string[] {
  const root = join(vault, 'projects');
  const raw = pythonTrim(String(names ?? ''));

  if (all && raw) throw badInput('--all 与 --name 只能给一个');
  if (!all && !raw) {
    throw badInput(`要导出哪些项目？给 ${APP_NAME} obsidian export --name <项目名>[,<项目名>...]，或 --all 导出全部`);
  }

  if (all) {
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      throw notFound(`vault 里没有 projects/ 目录: ${root}`);
    }
    const list = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (!list.length) throw notFound(`projects/ 下没有任何项目: ${root}`);
    return list;
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of raw.split(',').map((s) => pythonTrim(s)).filter(Boolean)) {
    if (seen.has(name)) continue;
    seen.add(name);
    assertSafeName(name, '项目名');
    if (!isDir(join(root, name))) {
      throw notFound(`项目不存在: projects/${name}（先跑 ${APP_NAME} obsidian projects 看有哪些）`);
    }
    out.push(name);
  }
  return out;
}

export async function exportProjects({
  names,
  all,
  out,
  flagVault,
  transport,
}: {
  names?: string;
  all?: boolean;
  out?: string;
  flagVault?: string;
  transport?: string;
} = {}) {
  const { vault, source } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const picked = pickProjects(vault, { names, all });

  const entries: ZipEntryInput[] = [];
  const manifestProjects = [];
  const skipped = [];
  let fileBytes = 0;

  for (const name of picked) {
    const dirRel = `projects/${name}`;
    const dirAbs = join(vault, dirRel);
    const files: Array<{ path: string; size: number; sha256: string }> = [];
    let projectPath: string | null = null;

    for (const rel of listProjectFiles(dirAbs)) {
      const abs = join(dirAbs, ...rel.split('/'));
      let buf: Buffer;
      let mtime: Date;
      try {
        buf = readFileSync(abs);
        mtime = statSync(abs).mtime;
      } catch {
        skipped.push({ project: name, path: `${dirRel}/${rel}`, reason: '读取失败' });
        continue;
      }
      entries.push({ name: `${dirRel}/${rel}`, data: buf, mtime });
      files.push({ path: rel, size: buf.length, sha256: sha256(buf) });
      fileBytes += buf.length;
    }

    try {
      projectPath = projectBindingOf(readVaultText(join(dirAbs, `Base-${name}.md`)));
    } catch {
      projectPath = null;
    }

    manifestProjects.push({ name, dir: dirRel, projectPath, fileCount: files.length, files });
  }

  const manifest = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    createdAt: formatLocalTimestamp(),
    app: `${APP_NAME}@${VERSION}`,
    source: { vault, vaultSource: source },
    projects: manifestProjects,
    ...(skipped.length ? { skipped } : {}),
  };
  entries.unshift({ name: MANIFEST_NAME, data: `${JSON.stringify(manifest, null, 2)}\n` });

  const zip = buildZip(entries);

  const summary = {
    status: 'ok',
    configured: true,
    vault,
    bytes: zip.length,
    fileBytes,
    fileCount: entries.length - 1,
    projects: manifestProjects.map((p) => ({
      name: p.name,
      files: p.fileCount,
      bytes: p.files.reduce((s, f) => s + f.size, 0),
      projectPath: p.projectPath,
    })),
    ...(skipped.length ? { skipped } : {}),
  };

  const filename = exportFilename(picked, !!all);
  if (!out && transport === 'http') {
    return {
      ...summary,
      filename,
      download: { buffer: zip, filename, contentType: 'application/zip' },
    };
  }

  const defaultedOut = !out;
  const target = !out ? resolve(filename) : isAbsolute(String(out)) ? String(out) : resolve(String(out));
  const outAbs = defaultedOut ? uniqueOutPath(target) : target;
  await fsp.mkdir(join(outAbs, '..'), { recursive: true });
  await fsp.writeFile(outAbs, zip);

  return {
    ...summary,
    out: outAbs,
    ...(defaultedOut ? { defaultedOut: true } : {}),
    next: `目标机器上：${APP_NAME} obsidian import --file "${outAbs}"`,
  };
}

function rewriteProjectBinding(data: Buffer, projectAbs: string): Buffer {
  const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return Buffer.isBuffer(data) ? data : Buffer.from(data);

  const value = String(projectAbs).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const line = `project: "${value}"`;
  const body = fm[1]!;
  const next = /^\s*project\s*:/m.test(body) ? body.replace(/^\s*project\s*:.*$/m, line) : `${body}\n${line}`;

  const at = fm.index + fm[0].indexOf(body);
  return Buffer.from(`${text.slice(0, at)}${next}${text.slice(at + body.length)}`, 'utf8');
}

interface ImportPlan {
  name: string;
  dirRel: string;
  files: Array<{ rel: string; data: Buffer; mtime: Date }>;
  projectPath: string | null;
}

export async function importProjects({
  file,
  uploadName,
  force,
  dryRun,
  projectPath,
  flagVault,
}: {
  file?: string;
  uploadName?: string;
  force?: boolean;
  dryRun?: boolean;
  projectPath?: string;
  flagVault?: string;
} = {}) {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);
  if (!file) throw badInput(`--file 必填：要导入哪个 zip`);

  const zipAbs = isAbsolute(String(file)) ? String(file) : resolve(String(file));
  const fileLabel = uploadName || zipAbs;
  let buf: Buffer;
  try {
    buf = await fsp.readFile(zipAbs);
  } catch (e) {
    if ((e as { code?: string }) && (e as { code?: string }).code === 'ENOENT') {
      throw notFound(`zip 不存在: ${fileLabel}`);
    }
    throw badInput(`zip 读不出来: ${fileLabel} —— ${(e as { message?: string })?.message || e}`);
  }

  const entries = readZip(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));

  const manifestEntry = byName.get(MANIFEST_NAME);
  if (!manifestEntry) throw badInput(`这不是 ${APP_NAME} 的项目迁移包：缺 ${MANIFEST_NAME}`);
  let manifest: { format?: string; version?: number; projects?: Array<Record<string, unknown>> };
  try {
    manifest = JSON.parse(manifestEntry.data.toString('utf8')) as typeof manifest;
  } catch (e) {
    throw badInput(`${MANIFEST_NAME} 不是合法 JSON —— ${(e as { message?: string })?.message || e}`);
  }
  if (!manifest || manifest.format !== EXPORT_FORMAT) {
    throw badInput(`包格式不符: ${manifest && manifest.format}（期望 ${EXPORT_FORMAT}）`);
  }
  const version = Number(manifest.version);
  if (!Number.isFinite(version) || version > EXPORT_VERSION) {
    throw badInput(`包版本 ${manifest.version} 高于本机支持的 ${EXPORT_VERSION} —— 先升级 ${APP_NAME}`);
  }
  if (!Array.isArray(manifest.projects) || !manifest.projects.length) {
    throw badInput(`${MANIFEST_NAME} 里没有项目`);
  }

  const targetProjectPath = projectPath ? resolve(String(projectPath)) : null;
  if (targetProjectPath && !isDir(targetProjectPath)) {
    throw notFound(`--project-path 指向的目录不存在: ${targetProjectPath}`);
  }

  const plan: ImportPlan[] = [];
  const problems: string[] = [];
  for (const p of manifest.projects) {
    const name = String((p && p.name) || '');
    try {
      assertSafeName(name, '项目名');
    } catch (e) {
      problems.push(`${name || '(空名)'}: ${(e as { message?: string })?.message || e}`);
      continue;
    }
    if (!Array.isArray(p.files)) {
      problems.push(`${name}: manifest 缺 files 列表`);
      continue;
    }

    const missing: string[] = [];
    const mismatched: string[] = [];
    const files: ImportPlan['files'] = [];
    for (const f of p.files as Array<{ path?: unknown; sha256?: unknown }>) {
      const rel = String((f && f.path) || '');
      try {
        assertSafeRelPath(rel, { label: `项目 ${name} 的文件路径` });
      } catch {
        mismatched.push(`${rel || '(空)'}（路径非法）`);
        continue;
      }
      const entry = byName.get(`projects/${name}/${rel}`);
      if (!entry) {
        missing.push(rel);
        continue;
      }
      if (f.sha256 && sha256(entry.data) !== f.sha256) {
        mismatched.push(rel);
        continue;
      }
      files.push({ rel, data: entry.data, mtime: entry.mtime });
    }

    if (missing.length || mismatched.length) {
      const detail = [...missing, ...mismatched].slice(0, 3).join(', ');
      problems.push(
        `${name}: ${missing.length ? `缺 ${missing.length} 个文件` : ''}` +
          `${mismatched.length ? `${missing.length ? ' / ' : ''}${mismatched.length} 个哈希不符` : ''}` +
          `（${detail}${missing.length + mismatched.length > 3 ? ' …' : ''}）`,
      );
      continue;
    }
    plan.push({ name, dirRel: `projects/${name}`, files, projectPath: (p && (p.projectPath as string)) || null });
  }
  if (problems.length) {
    throw badInput(`包校验未通过，**未写入任何文件**:\n  - ${problems.join('\n  - ')}`);
  }

  const conflicts = plan.filter((p) => isDir(join(vault, p.dirRel))).map((p) => p.name);
  if (conflicts.length && !force && !dryRun) {
    throw badInput(
      `目标 vault 里已存在同名项目: ${conflicts.join(', ')} —— 确认要覆盖就加 --force` +
        `（覆盖前会把这些目录整份备份到数据目录的 backup/ 下）；只想看会做什么用 --dry-run`,
    );
  }

  const declared = new Set(plan.flatMap((p) => p.files.map((f) => `projects/${p.name}/${f.rel}`)));
  const ignored = entries.map((e) => e.name).filter((n) => n !== MANIFEST_NAME && !declared.has(n));

  const summary = plan.map((p) => ({
    name: p.name,
    dir: p.dirRel,
    files: p.files.length,
    bytes: p.files.reduce((s, f) => s + f.data.length, 0),
    conflict: isDir(join(vault, p.dirRel)),
    projectPath: targetProjectPath || p.projectPath,
    projectPathExists: (() => {
      const at = targetProjectPath || p.projectPath;
      return at ? isDir(at) : null;
    })(),
  }));

  if (dryRun) {
    return {
      status: 'ok',
      configured: true,
      dryRun: true,
      vault,
      file: fileLabel,
      wouldImport: summary,
      ...(conflicts.length ? { wouldOverwrite: conflicts } : {}),
      ...(ignored.length ? { ignored } : {}),
      note: '只做了校验与规划，没有写入任何文件；去掉 --dry-run 才真正导入',
    };
  }

  let backupDir: string | null = null;
  for (const p of plan.filter((x) => isDir(join(vault, x.dirRel)))) {
    if (!backupDir) {
      backupDir = join(dataDirFromEnv(), 'backup', `import-${Date.now()}`);
      await fsp.mkdir(backupDir, { recursive: true });
    }
    await fsp.cp(join(vault, p.dirRel), join(backupDir, p.name), { recursive: true });
  }

  const written = [];
  for (const p of plan) {
    const dirAbs = join(vault, p.dirRel);
    if (isDir(dirAbs)) await fsp.rm(dirAbs, { recursive: true, force: true });
    await fsp.mkdir(dirAbs, { recursive: true });

    for (const f of p.files) {
      const abs = join(dirAbs, ...f.rel.split('/'));
      await fsp.mkdir(join(abs, '..'), { recursive: true });
      let data = f.data;
      if (targetProjectPath && f.rel === `Base-${p.name}.md`) {
        data = rewriteProjectBinding(data, targetProjectPath);
      }
      await fsp.writeFile(abs, data);
      if (f.mtime instanceof Date && !Number.isNaN(f.mtime.getTime())) {
        await fsp.utimes(abs, f.mtime, f.mtime).catch(() => {});
      }
    }
    written.push({
      name: p.name,
      dir: p.dirRel,
      files: p.files.length,
      projectPath: targetProjectPath || p.projectPath,
      projectPathRewritten: !!(targetProjectPath && targetProjectPath !== p.projectPath),
    });
  }

  return {
    status: 'ok',
    configured: true,
    vault,
    file: fileLabel,
    imported: written,
    ...(backupDir ? { backup: backupDir } : {}),
    ...(ignored.length ? { ignored } : {}),
    next:
      `索引不在包里（绑死绝对路径与 embedding 维度），导入后要重建：${APP_NAME} kb index` +
      `；核对红链：${APP_NAME} obsidian scan --project <项目根> --project-name ${written.map((w) => w.name).join(',')}`,
  };
}

export { fmtBytes };
