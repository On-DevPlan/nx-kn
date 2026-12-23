// obsidian 域：未解析双链的 RPress 文件夹语法修复。
//
// 语义（用户约定）：A 文档里出现 `[[bbb]]` 且 bbb 未解析时，在 A 文档所在目录下
// 创建同名目录 `A/`，把目标笔记写成 `A/bbb.md`。于是 `[[bbb]]` 按 basename 解析成功，
// 同时保住了「一篇文档 = 一个文件夹」的 RPress 阅读结构。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { APP_NAME } from '../../core/paths.js';
import {
  baseName,
  genFrontmatterYaml,
  sanitizeName,
  scanVaultUnresolved,
  splitExt,
} from '../../core/obsidian-links.js';
import { isDir, resolveVault } from './base.js';

function parentOf(rel: string): string {
  const d = dirname(rel).replace(/\\/g, '/');
  return d === '.' ? '' : d;
}

/** `a/b` 这种带路径的双链：逐段清洗，保留层级。 */
function sanitizeLinkPath(link: string): string[] {
  return String(link)
    .split('/')
    .map((s) => sanitizeName(s))
    .filter(Boolean);
}

export interface RpressTargetInfo {
  /** 相对 vault 根的目标路径（RPress 文件夹语法：A.md 的 [[bbb]] → A/bbb.md）。 */
  target: string;
  /** 出处文档的 basename 去扩展名（写进 bklink）。 */
  sourceStem: string;
  /** 目标笔记标题（链接最后一段清洗后的名字）。 */
  title: string;
}

/**
 * 计算 RPress 落点：出处 `A.md` 的 `[[bbb]]` → `A/bbb.md`（`a/b` 带路径链接按层级展开）。
 * `repair` 与 `prompt get`（把目标路径嵌进提示词）共用这一处，落点口径不会分叉。
 */
export function rpressTargetFor(sourceRel: string, link: string): RpressTargetInfo {
  const segs = sanitizeLinkPath(link);
  const sourceStem = splitExt(baseName(sourceRel))[0]!;
  const parent = parentOf(sourceRel);
  const folder = parent ? `${parent}/${sourceStem}` : sourceStem;
  return {
    target: `${folder}/${segs.join('/')}.md`,
    sourceStem,
    title: segs[segs.length - 1] || sanitizeName(link),
  };
}

export interface RepairTarget {
  link: string;
  source: string;
  target: string;
  created: boolean;
  reason?: string;
}

export async function repair({
  source,
  link,
  dryRun = false,
  flagVault,
}: {
  source?: string;
  link?: string;
  dryRun?: boolean;
  flagVault?: string;
} = {}) {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) {
    throw badInput(`vault 未设置 —— 先跑 ${APP_NAME} obsidian set vault=<绝对路径>`);
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const sourceFilter = source ? String(source).replace(/\\/g, '/').replace(/^\/+/, '') : null;
  const linkFilter = link ? String(link) : null;

  const unresolved = scanVaultUnresolved(vault).filter((item) => {
    if (linkFilter && item.link !== linkFilter) return false;
    if (!sourceFilter) return true;
    return item.sources.some((s) => s.file === sourceFilter);
  });

  if (linkFilter && !unresolved.length) {
    throw notFound(`没有找到未解析双链: ${linkFilter}${sourceFilter ? `（范围: ${sourceFilter}）` : ''}`);
  }

  const made: RepairTarget[] = [];
  const skipped: RepairTarget[] = [];
  const seen = new Set<string>();

  for (const item of unresolved) {
    const sources = sourceFilter
      ? item.sources.filter((s) => s.file === sourceFilter)
      : item.sources;

    for (const src of sources) {
      const sourceRel = String(src.file);
      const { target: targetRel, sourceStem, title } = rpressTargetFor(sourceRel, item.link);
      if (seen.has(targetRel)) continue;

      const record: RepairTarget = {
        link: item.link,
        source: sourceRel,
        target: targetRel,
        created: false,
      };

      const abs = join(vault, targetRel);
      if (existsSync(abs)) {
        skipped.push({ ...record, reason: '目标已存在' });
        continue;
      }
      if (dryRun) {
        made.push(record);
        seen.add(targetRel);
        continue;
      }

      const yaml = genFrontmatterYaml({ bklink: [sourceStem] });
      const body = `${yaml}\n\n# ${title}\n`;
      await fsp.mkdir(dirname(abs), { recursive: true });
      await fsp.writeFile(abs, body, 'utf8');
      made.push({ ...record, created: true });
      seen.add(targetRel);
    }
  }

  return {
    status: 'ok',
    configured: true,
    vault,
    dryRun: !!dryRun,
    unresolved: unresolved.length,
    count: made.length,
    created: made.filter((x) => x.created).length,
    planned: dryRun ? made.length : 0,
    targets: made,
    skipped,
    note: dryRun
      ? '预演：未写入任何文件；去掉 --dry-run 才会真正创建'
      : made.length
        ? '已按 RPress 文件夹语法创建：<源文档名>/<链接>.md（骨架含 frontmatter 与标题，正文可用 AI 补全）'
        : '没有需要创建的目标（全部已存在或没有未解析链接）',
  };
}
