// 随包 skill 的发现、分组、安装与导出。
//
// 多 skill 约定（见脚手架 B04）：
//   - 主 skill 名 = package.json.name（nx-kn），默认 install 装它
//   - groups.json 是便捷聚合而非第二事实源；缺失/损坏时降级为目录扫描
import fsp from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { badInput, blocked, notFound, specError } from '../errors/index.js';
import { assertSafeName, APP_NAME } from '../paths.js';
import { asAbsolutePath, type AbsolutePath } from '../brand.js';
import {
  hasInstallHooks,
  runPreInstall,
  runPostInstall,
  diffRendered,
  copyRendered,
} from './install.js';
import { emit, loadHookConfig } from './bus.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export function assetsDir(): AbsolutePath {
  const override = process.env.NX_KN_ASSETS;
  const candidates = [
    ...(override ? [override] : []),
    join(HERE, '..', '..', '..', 'assets'),
    join(process.cwd(), 'assets'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return asAbsolutePath(dir);
  }
  throw specError('找不到 assets/ 目录（尝试过: ' + candidates.join(', ') + '）');
}

export const defaultSkillsDir = (): AbsolutePath =>
  asAbsolutePath(join(process.env.HOME || process.env.USERPROFILE || '', '.claude', 'skills'));

function packageName(): string {
  try {
    const raw = readFileSync(join(HERE, '..', '..', '..', 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { name?: unknown };
    return typeof pkg.name === 'string' ? pkg.name : APP_NAME;
  } catch {
    return APP_NAME;
  }
}

export interface GroupSpec {
  skills: string[];
  summary?: string;
}

export interface GroupsManifest {
  groups: Record<string, GroupSpec>;
  defaultGroup: string | null;
  pkgName: string;
  source: 'manifest' | 'assets-dirs';
  warning?: string;
}

// 读 groups.json；文件缺失或 JSON 损坏 → 降级为目录扫描（每个含 SKILL.md 的
// 目录自成一个 group）。schema 错误不降级——那是作者打包事故，必须显眼。
export async function loadGroups(): Promise<GroupsManifest> {
  const root = assetsDir();
  const pkgName = packageName();
  const file = join(root, 'groups.json');

  if (!existsSync(file)) {
    const groups = await scanGroups(root);
    return { groups, defaultGroup: pkgName in groups ? pkgName : null, pkgName, source: 'assets-dirs' };
  }

  let raw: string;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch {
    const groups = await scanGroups(root);
    return { groups, defaultGroup: pkgName in groups ? pkgName : null, pkgName, source: 'assets-dirs' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (e) {
    const groups = await scanGroups(root);
    return {
      groups,
      defaultGroup: pkgName in groups ? pkgName : null,
      pkgName,
      source: 'assets-dirs',
      warning: `groups.json 解析失败（${(e as Error).message}），已降级到目录扫描`,
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw badInput('groups.json 顶层必须是对象');
  }
  const manifest = parsed as Record<string, unknown>;
  if (!('version' in manifest)) throw badInput('groups.json 缺 version 字段');
  const rawGroups = manifest.groups;
  if (!rawGroups || typeof rawGroups !== 'object' || Array.isArray(rawGroups)) {
    throw badInput('groups.json 缺 groups 对象（或类型错）');
  }

  const groups: Record<string, GroupSpec> = {};
  const seen = new Set<string>();
  for (const [gname, g] of Object.entries(rawGroups as Record<string, unknown>)) {
    if (typeof gname !== 'string' || !gname) throw badInput('group 名不能为空');
    if (gname.startsWith('-')) throw badInput(`group 名不能以 '-' 开头: '${gname}'`);
    assertSafeName(gname, 'group 名');
    if (typeof g !== 'object' || g === null || Array.isArray(g)) {
      throw badInput(`group ${gname} 必须是对象`);
    }
    const gg = g as Record<string, unknown>;
    if (!Array.isArray(gg.skills)) {
      throw badInput(`group ${gname} 缺 skills 数组`);
    }
    const skills: string[] = [];
    for (const s of gg.skills) {
      if (typeof s !== 'string' || !s) throw badInput(`group ${gname} 含非法 skill 名`);
      assertSafeName(s, 'skill 名');
      if (seen.has(s)) continue;
      seen.add(s);
      skills.push(s);
    }
    groups[gname] = { skills, summary: typeof gg.summary === 'string' ? gg.summary : '' };
  }

  return {
    groups,
    defaultGroup: pkgName in groups ? pkgName : null,
    pkgName,
    source: 'manifest',
  };
}

async function scanGroups(root: AbsolutePath): Promise<Record<string, GroupSpec>> {
  const out: Record<string, GroupSpec> = {};
  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isDirectory() && existsSync(join(root, e.name, 'SKILL.md'))) {
      out[e.name] = { skills: [e.name], summary: '' };
    }
  }
  return out;
}

export async function bundledSkillNames(): Promise<string[]> {
  const root = assetsDir();
  try {
    const entries = await fsp.readdir(root, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && existsSync(join(root, e.name, 'SKILL.md')))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

export interface InstallResult {
  status: 'ok' | 'conflict' | 'skipped';
  name: string;
  path: string;
  files: number;
  installed?: boolean;
  replaced?: boolean;
}

export async function inspectInstall(
  name: unknown,
  toRoot?: string,
): Promise<{ name: string; path: string; changed: string[]; dstExisted: boolean }> {
  const safe = assertSafeName(name, 'skill 名');
  const src = join(assetsDir(), safe);
  if (!existsSync(join(src, 'SKILL.md'))) {
    const available = await bundledSkillNames();
    throw notFound(`未找到内置 skill: ${safe}（可用: ${available || '(无)'}）`);
  }
  const dst = join(toRoot || defaultSkillsDir(), safe);
  const changed = await diffTrees(src, dst);
  return { name: safe, path: dst, changed, dstExisted: existsSync(dst) };
}

export async function installOne(
  name: unknown,
  opts: { to?: string; force?: boolean } = {},
): Promise<InstallResult> {
  const safe = assertSafeName(name, 'skill 名');
  const src = join(assetsDir(), safe);
  if (!existsSync(join(src, 'SKILL.md'))) {
    const available = await bundledSkillNames();
    throw notFound(`未找到内置 skill: ${safe}（可用: ${available || '(无)'}）`);
  }
  const skillsRoot = opts.to || defaultSkillsDir();
  const dst = join(skillsRoot, safe);

  if (!hasInstallHooks(safe)) {
    const changed = await diffTrees(src, dst);
    if (!changed.length) return { status: 'skipped', name: safe, path: dst, files: 0 };
    const dstExisted = existsSync(dst);
    if (dstExisted && !opts.force) {
      return { status: 'conflict', name: safe, path: dst, files: changed.length };
    }
    if (dstExisted) await fsp.rm(dst, { recursive: true, force: true });
    await fsp.cp(src, dst, { recursive: true, dereference: true, force: true });
    return {
      status: 'ok',
      name: safe,
      path: dst,
      files: changed.length,
      installed: !dstExisted,
      replaced: dstExisted,
    };
  }

  const { config, vars } = await runPreInstall(safe, {
    skillsRoot,
    dst,
    force: !!opts.force,
  });

  const changed = await diffRendered(src, dst, vars);
  if (!changed.length) return { status: 'skipped', name: safe, path: dst, files: 0 };
  const dstExisted = existsSync(dst);
  if (dstExisted && !opts.force) {
    return { status: 'conflict', name: safe, path: dst, files: changed.length };
  }
  if (dstExisted) await fsp.rm(dst, { recursive: true, force: true });
  const files = await copyRendered(src, dst, vars);
  await runPostInstall(safe, { skillsRoot, dst, force: !!opts.force }, config, vars);
  return {
    status: 'ok',
    name: safe,
    path: dst,
    files,
    installed: !dstExisted,
    replaced: dstExisted,
  };
}

export interface GroupInstallResult {
  status: 'ok' | 'conflict';
  group: string;
  skills: InstallResult[];
}

export async function installGroup(
  group: unknown,
  opts: { to?: string; force?: boolean } = {},
): Promise<GroupInstallResult> {
  const key = String(group || '').trim();
  const manifest = await loadGroups();
  const spec = manifest.groups[key];
  if (!spec) {
    throw badInput(`未知 group: ${key}（可用: ${Object.keys(manifest.groups).join(', ')}）`);
  }
  return installNames([...new Set(spec.skills)], key, opts);
}

export async function installAll(
  opts: { to?: string; force?: boolean } = {},
): Promise<GroupInstallResult> {
  const names = await bundledSkillNames();
  if (!names.length) throw specError('assets/ 内没有可安装的 skill（找不到任何 SKILL.md）');
  return installNames(names, '*', opts);
}

async function installNames(
  names: string[],
  label: string,
  opts: { to?: string; force?: boolean },
): Promise<GroupInstallResult> {
  if (!opts.force) {
    const conflicts: InstallResult[] = [];
    for (const n of names) {
      const targetDir = join(opts.to || defaultSkillsDir(), n);
      let changed: string[];
      if (hasInstallHooks(n)) {
        const srcN = join(assetsDir(), n);
        const cfg = await loadHookConfig(srcN);
        const pre = await emit('skill:pre-install', n, cfg, {
          cwd: process.cwd(),
          skillsDir: opts.to || defaultSkillsDir(),
          sourceDir: srcN,
          targetDir,
          force: false,
          vars: {},
        });
        if (pre.blocked) throw blocked(pre.reason || '安装被 hook 阻断');
        changed = await diffRendered(srcN, targetDir, pre.vars);
      } else {
        changed = (await inspectInstall(n, opts.to)).changed;
      }
      if (existsSync(targetDir) && changed.length) {
        conflicts.push({ status: 'conflict', name: n, path: targetDir, files: changed.length });
      }
    }
    if (conflicts.length) return { status: 'conflict', group: label, skills: conflicts };
  }

  const skills: InstallResult[] = [];
  for (const n of names) skills.push(await installOne(n, { to: opts.to, force: opts.force }));
  return { status: 'ok', group: label, skills };
}

async function diffTrees(src: string, dst: string, rel = ''): Promise<string[]> {
  const changed: string[] = [];
  let entries;
  try {
    entries = await fsp.readdir(src, { withFileTypes: true });
  } catch {
    return changed;
  }
  for (const e of entries) {
    const s = join(src, e.name);
    const d = join(dst, e.name);
    if (e.isDirectory()) {
      changed.push(...(await diffTrees(s, d, rel ? rel + '/' + e.name : e.name)));
    } else if (e.isFile()) {
      let same = false;
      try {
        const [a, b] = await Promise.all([fsp.readFile(s), fsp.readFile(d)]);
        same = a.equals(b);
      } catch {
        same = false;
      }
      if (!same) changed.push(rel ? `${rel}/${e.name}` : e.name);
    }
  }
  return changed;
}

// ---------- 旧 runtime/skill.js 的 API 形状（CLI --json 契约）----------

export interface PerSkill {
  skill: string;
  path: string;
  installed: boolean;
  replaced: boolean;
  skipped: boolean;
  conflict: boolean;
  files: number | null;
  count: number | null;
}

function perSkill(r: InstallResult): PerSkill {
  return {
    skill: r.name,
    path: r.path,
    installed: !!r.installed,
    replaced: !!r.replaced,
    skipped: r.status === 'skipped',
    conflict: r.status === 'conflict',
    files: r.files ?? null,
    count: r.status === 'conflict' ? r.files : null,
  };
}

export interface SkillInstallOutput {
  status: 'ok' | 'conflict';
  all?: boolean;
  group?: string | null;
  skill?: string;
  count?: number;
  skills?: PerSkill[];
  path?: string;
  files?: number;
  installed?: boolean;
  replaced?: boolean;
  skipped?: boolean;
  conflict?: boolean;
}

export async function runInstall({
  name,
  group,
  all,
  to,
  force,
}: {
  name?: string;
  group?: string;
  all?: boolean;
  to?: string;
  force?: boolean;
} = {}): Promise<SkillInstallOutput> {
  if (group !== undefined && group !== null) {
    if (typeof group !== 'string' || !group.trim()) throw badInput('--group 值不能为空');
    if (group.startsWith('-')) throw badInput(`--group 值不能以 '-' 开头: '${group}'`);
  }
  const hasName = name !== undefined && name !== null && name !== '';
  if (hasName && group !== undefined && group !== null) {
    throw badInput('--group 与位置参数 [name] 互斥；二选一');
  }
  if (all) {
    if (hasName || (group !== undefined && group !== null)) {
      throw badInput('--all 与 [name] / --group 互斥；它会安装全部 skill');
    }
    const r = await installAll({ to, force: true });
    const skills = r.skills.map(perSkill);
    return { status: 'ok', all: true, count: skills.length, skills };
  }
  if (group !== undefined && group !== null) {
    const r = await installGroup(group, { to, force });
    return {
      status: r.status === 'conflict' ? 'conflict' : 'ok',
      group: r.group,
      skills: r.skills.map(perSkill),
    };
  }
  const skillName = hasName ? String(name) : APP_NAME;
  const r = await installOne(skillName, { to, force });
  return {
    status: r.status === 'conflict' ? 'conflict' : 'ok',
    skill: skillName,
    group: null,
    path: r.path,
    files: r.files,
    installed: !!r.installed,
    replaced: !!r.replaced,
    skipped: r.status === 'skipped',
    conflict: r.status === 'conflict',
  };
}

export interface GroupListItem {
  name: string;
  skills: string[];
  summary: string;
  isDefault: boolean;
}

export async function runList(): Promise<{
  skills: string[];
  groups: GroupListItem[];
  defaultGroup: string | null;
  pkgName: string;
  source: string;
}> {
  const { groups, defaultGroup, pkgName, source } = await loadGroups();
  const skillSet = new Set<string>();
  for (const g of Object.values(groups)) for (const s of g.skills) skillSet.add(s);
  return {
    skills: [...skillSet],
    groups: Object.entries(groups).map(([name, g]) => ({
      name,
      skills: g.skills,
      summary: g.summary || '',
      isDefault: name === defaultGroup,
    })),
    defaultGroup,
    pkgName,
    source,
  };
}

export async function runGroups(): Promise<{
  groups: GroupListItem[];
  defaultGroup: string | null;
  pkgName: string;
  source: string;
}> {
  const r = await runList();
  return { groups: r.groups, defaultGroup: r.defaultGroup, pkgName: r.pkgName, source: r.source };
}

