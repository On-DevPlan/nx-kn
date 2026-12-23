// obsidian 域：内嵌 prompt 的运行时上下文（`nx-kn prompt get`）。
//
// 把随包 skill 原文（core/skills/prompt.ts）与「基于知识库根现算的执行上下文」合在一起：
//   · 工作目录 = 知识库根（vault）；所有脚本都自带 `cd <vault> &&`，执行前先切过去
//   · 规范文档登记表：存在的给出绝对路径让 agent 直接 Read；缺失的标出来（按 SOP 问用户）
//   · 当前未解析红链（知识库根现扫）：出处文件/行号/该行原文 + RPress 目标路径 +
//     已生成的 frontmatter —— agent 拿到就能直接 Read 出处、写目标笔记，不用自己找库/扫链
//   · 可直接执行的 nx-kn 脚本（spec / repair / check / scan，全部先 cd 到知识库根）
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildEmbeddedPrompt } from '../../core/skills/prompt.js';
import type { EmbeddedPromptDoc } from '../../core/skills/prompt.js';
import {
  genFrontmatterYaml,
  readVaultText,
  scanVaultUnresolved,
} from '../../core/obsidian-links.js';
import { isDir, resolvePaths, resolveVault } from './base.js';
import { rpressTargetFor } from './repair.js';

export interface RepairPromptSpec {
  key: string;
  rel: string;
  /** 绝对路径；vault 未定位到时为 null。 */
  path: string | null;
  exists: boolean;
}

export interface RepairPromptTarget {
  link: string;
  source: string;
  line: number;
  sourceAbs: string;
  /** 出处那一行的原文（去掉首尾空白），供 agent 判断上下文。 */
  lineText: string;
  /** RPress 嵌套目标路径（相对 vault 根）。 */
  target: string;
  targetAbs: string;
  exists: boolean;
  /** 已按 nx-kn 口径生成的 frontmatter（照抄到目标文件开头即可）。 */
  frontmatter: string;
}

export interface RepairPromptResult {
  status: 'ok';
  skill: string;
  vault: string | null;
  vaultSource: string | null;
  /** 知识库根（工作目录）；未定位到可用目录时为 null。 */
  cwd: string | null;
  /** 运行时上下文段（prompt 的前半部分）。 */
  context: string;
  /** 完整提示词：运行时上下文 + 随包 SOP 原文。 */
  prompt: string;
  chars: number;
  docs: EmbeddedPromptDoc[];
  specs: RepairPromptSpec[];
  unresolved: { count: number; targets: RepairPromptTarget[] };
  hints: string[];
}

/** 双引号包住路径并转义 shell 敏感字符（命令用正斜杠路径，bash / cmd 都能吃）。 */
function shellQuote(s: string): string {
  return `"${s.replace(/(["$`\\])/g, '\\$1')}"`;
}

/** 每条命令自带 `cd <知识库根> &&` —— 满足「执行命令前先切到对应工作目录」。 */
function cmdWithCwd(vault: string, command: string): string {
  return `cd ${shellQuote(vault.replace(/\\/g, '/'))} && ${command}`;
}

/** 组装上下文段 + 完整 prompt。 */
export async function buildRepairPrompt(opts: { flagVault?: string } = {}): Promise<RepairPromptResult> {
  const embedded = await buildEmbeddedPrompt();
  const { vault, source } = await resolveVault({ flagVault: opts.flagVault });
  const paths = await resolvePaths({ flagVault: opts.flagVault });
  const specs: RepairPromptSpec[] = (
    (paths.docs || []) as Array<{ key: string; rel: string; path: string | null; exists: boolean }>
  ).map((d) => ({ key: d.key, rel: d.rel, path: d.path ?? null, exists: !!d.exists }));
  // 「规范文档缺失」已由下面的规范清单逐条标出，提示区不再重复
  const hints = ((paths.hints as string[]) || []).filter(
    (h) => typeof h === 'string' && h.trim() && !h.startsWith('规范文档缺失:'),
  );
  const hasVault = !!vault && isDir(vault);

  const targets: RepairPromptTarget[] = [];
  let linkCount = 0;
  if (hasVault && vault) {
    const unresolved = scanVaultUnresolved(vault);
    linkCount = unresolved.length;
    const now = new Date();
    for (const item of unresolved) {
      for (const src of item.sources) {
        const sourceRel = String(src.file);
        const info = rpressTargetFor(sourceRel, item.link);
        const sourceAbs = join(vault, sourceRel);
        const targetAbs = join(vault, info.target);
        const lines = readVaultText(sourceAbs).split('\n');
        targets.push({
          link: item.link,
          source: sourceRel,
          line: src.line,
          sourceAbs,
          lineText: (lines[src.line - 1] ?? '').trim(),
          target: info.target,
          targetAbs,
          exists: existsSync(targetAbs),
          frontmatter: genFrontmatterYaml({ bklink: [info.sourceStem], now }),
        });
      }
    }
  }

  const out: string[] = [];
  out.push('# nx-kn prompt get · 运行时上下文（基于知识库根现算）');
  out.push('');
  out.push(
    '> 下面是 `nx-kn prompt get` 在知识库根现算的执行上下文：直接 Read 给出的文件，再按后面的标准 SOP 创建/校验笔记。',
  );
  out.push('');
  if (!vault) {
    out.push(
      '- 知识库根：**未配置**（没找到 vault / 知识库根）。先按 SOP 步骤 0.3 让用户给路径并登记：`nx-kn obsidian set vault=<绝对路径>`。',
    );
  } else if (!hasVault) {
    out.push(
      `- 知识库根：\`${vault}\`（**目录不存在**，来源：${source || '未知'}）——先向用户确认 / 修正 vault 配置。`,
    );
  } else {
    const shellVault = vault.replace(/\\/g, '/');
    out.push(`- 知识库根（工作目录）：\`${vault}\`（来源：${source || '未知'}）`);
    out.push(
      `- **执行任何命令前先切换到该目录**：\`cd ${shellQuote(shellVault)}\`；下面每条脚本都已自带这个 cd。`,
    );
  }
  for (const h of hints) out.push(`- 提示：${h}`);
  out.push('');
  out.push('## 规范文档（存在就直接 Read 绝对路径；缺失按 SOP 步骤 0.2 问用户）');
  if (!specs.length) {
    out.push('- （未登记任何规范文档）');
  } else {
    for (const d of specs) {
      const where = d.path ? `\`${d.path}\`` : '（无法解析路径）';
      out.push(
        `- \`${d.key}\`：\`${d.rel}\` → ${d.exists ? `【存在】直接 Read ${where}` : `【缺失】${where}`}`,
      );
    }
  }
  out.push('');
  out.push('## 未解析红链（知识库根现扫，已按 RPress 嵌套目录算出目标与 frontmatter）');
  if (!hasVault || !vault) {
    out.push('- （未定位到可用的知识库根，未执行扫描；先按上面的提示配置 vault）');
  } else if (!targets.length) {
    out.push('- 目前没有未解析红链（知识库根扫描结果为空）。仍可按 SOP 复核。');
  } else {
    out.push(
      `- 共 ${linkCount} 条链接 / ${targets.length} 个待创建目标（RPress 文件夹语法：出处 \`A.md\` 的 \`[[bbb]]\` → \`A/bbb.md\`，不平铺到 source 同目录）`,
    );
    let lastLink: string | null = null;
    let n = 0;
    for (const t of targets) {
      if (t.link !== lastLink) {
        lastLink = t.link;
        n += 1;
        out.push(`${n}. \`[[${t.link}]]\``);
      }
      out.push(
        `   - 出处：\`${t.source}\` 第 ${t.line} 行 → 直接 Read \`${t.sourceAbs}\`${
          t.lineText ? `（该行：\`${t.lineText.replace(/`/g, '\\`')}\`）` : ''
        }`,
      );
      out.push(
        `   - 目标：\`${t.target}\` → \`${t.targetAbs}\`${t.exists ? '（已存在，跳过）' : '（待创建）'}`,
      );
      out.push('   - frontmatter（直接照抄到目标文件开头）：');
      out.push('     ```yaml');
      for (const l of t.frontmatter.split('\n')) out.push(`     ${l}`);
      out.push('     ```');
    }
  }
  out.push('');
  out.push('## 可直接执行的脚本（已基于知识库根写好工作目录，每条命令都先 cd）');
  if (hasVault && vault) {
    out.push('```bash');
    out.push(`# 工作目录（知识库根）：${vault}`);
    out.push(cmdWithCwd(vault, 'nx-kn obsidian spec'));
    out.push(cmdWithCwd(vault, 'nx-kn obsidian spec --doc content'));
    out.push('# 预演 / 落盘（RPress：出处 A.md → A/bbb.md；也可以按上面的目标直接 Write）');
    out.push(cmdWithCwd(vault, 'nx-kn obsidian repair --dry-run'));
    out.push(cmdWithCwd(vault, 'nx-kn obsidian repair'));
    out.push('# 校验（快照落在知识库根）');
    out.push(cmdWithCwd(vault, 'nx-kn obsidian check --snapshot nxkn-snapshot.json'));
    for (const t of targets) {
      out.push(`# 写完 ${t.target} 后差分校验：`);
      out.push(
        cmdWithCwd(
          vault,
          `nx-kn obsidian check --snapshot-before nxkn-snapshot.json --new-file ${shellQuote(t.target)}`,
        ),
      );
    }
    out.push(cmdWithCwd(vault, 'nx-kn obsidian scan --json'));
    out.push('```');
  } else {
    out.push('（未定位到知识库根；先配置 vault，再按 SOP 里的命令执行。）');
  }
  out.push('');
  out.push('---');
  out.push('');
  out.push(
    '<!-- 以下为随包 skill 原文：kn-obsidian-repair-unresolved-links（SKILL.md + references/ + scripts/） -->',
  );
  out.push('');

  const context = out.join('\n').trimEnd();
  const prompt = `${context}\n\n${embedded.prompt}`;
  return {
    status: 'ok',
    skill: embedded.skill,
    vault: vault ?? null,
    vaultSource: source ?? null,
    cwd: hasVault ? vault : null,
    context,
    prompt,
    chars: prompt.length,
    docs: embedded.docs,
    specs,
    unresolved: { count: linkCount, targets },
    hints,
  };
}
