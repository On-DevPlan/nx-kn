// obsidian 域：内嵌 prompt 的运行时上下文（`nx-kn prompt get`）。
//
// 提示词 = 简短上下文 + 精简提示词（assets/.../PROMPT.md，只讲流程与要求）：
//   · 工作目录 = 知识库根（vault），校验命令都自带 `cd <vault> &&`
//   · 当前未解析红链（知识库根现扫）：出处文件/行号 + RPress 目标路径 +
//     已生成的 frontmatter —— agent 拿到就能直接 Read 出处、写目标笔记
//   · 规范文档只列出「已存在」的做可选参考；缺失的不提、不要求反问用户
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildCompactPrompt } from '../../core/skills/prompt.js';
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
  /** 完整提示词：运行时上下文 + 精简提示词（PROMPT.md）。 */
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

/** 组装上下文段 + 精简提示词。 */
export async function buildRepairPrompt(opts: { flagVault?: string } = {}): Promise<RepairPromptResult> {
  const embedded = await buildCompactPrompt();
  const { vault, source } = await resolveVault({ flagVault: opts.flagVault });
  const paths = await resolvePaths({ flagVault: opts.flagVault });
  const specs: RepairPromptSpec[] = (
    (paths.docs || []) as Array<{ key: string; rel: string; path: string | null; exists: boolean }>
  ).map((d) => ({ key: d.key, rel: d.rel, path: d.path ?? null, exists: !!d.exists }));
  // 「规范文档缺失」不再提示（精简提示词不依赖规范文档，也不要求反问用户）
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
  out.push('# nx-kn prompt get');
  out.push('');
  if (!vault) {
    out.push(
      '- 知识库根：**未配置**。先 `nx-kn obsidian set vault=<绝对路径>`，或 `nx-kn prompt get --vault <路径>`。',
    );
  } else if (!hasVault) {
    out.push(`- 知识库根：\`${vault}\`（**目录不存在**，来源：${source || '未知'}）——请确认 / 修正 vault 配置。`);
  } else {
    const shellVault = vault.replace(/\\/g, '/');
    out.push(`- 知识库根（工作目录）：\`${vault}\`（来源：${source || '未知'}）`);
    out.push(`- 执行命令前先切到该目录：\`cd ${shellQuote(shellVault)}\`（下面的命令都已自带 cd）。`);
  }
  for (const h of hints) out.push(`- 提示：${h}`);

  const existingSpecs = specs.filter((d) => d.exists && d.path);
  if (existingSpecs.length) {
    out.push('');
    out.push('## 可选参考的规范（不强制）');
    for (const d of existingSpecs) out.push(`- \`${d.key}\`：\`${d.path}\``);
  }

  out.push('');
  out.push('## 待补红链（把每个 `[[...]]` 当作读者提问来回答）');
  if (!hasVault || !vault) {
    out.push('- 未定位到可用的知识库根，未扫描红链；先按上面的提示配置 vault。');
  } else if (!targets.length) {
    out.push(
      '- 当前没有未解析红链。直接回复「当前没有未解析红链（count: 0）」并结束：不要 Write 文件、不要运行 check、不要声称 passed=true。',
    );
  } else {
    out.push(
      `- 共 ${linkCount} 条链接 / ${targets.length} 个目标（RPress 文件夹语法：出处 \`A.md\` 的 \`[[bbb]]\` → \`A/bbb.md\`）`,
    );
    let lastLink: string | null = null;
    let n = 0;
    for (const t of targets) {
      if (t.link !== lastLink) {
        lastLink = t.link;
        n += 1;
        out.push(`${n}. \`[[${t.link}]]\``);
      }
      const plain = t.lineText === `[[${t.link}]]`;
      const lineText = t.lineText && !plain ? `（该行：\`${t.lineText.replace(/`/g, '\\`')}\`）` : '';
      out.push(`   - 出处：Read \`${t.sourceAbs}\` 第 ${t.line} 行${lineText}`);
      out.push(
        `   - 目标：Write \`${t.targetAbs}\`（相对 \`${t.target}\`${t.exists ? '，已存在，跳过创建' : '，待创建'}）`,
      );
      out.push('   - frontmatter（照抄到目标文件开头）：');
      out.push('     ```yaml');
      for (const l of t.frontmatter.split('\n')) out.push(`     ${l}`);
      out.push('     ```');
    }
  }

  out.push('');
  out.push('## 校验命令（已带 cd <知识库根>）');
  if (hasVault && vault) {
    out.push('```bash');
    if (targets.length) {
      for (const t of targets) {
        out.push(
          `${cmdWithCwd(
            vault,
            `nx-kn obsidian check --new-file ${shellQuote(t.target)} --link ${shellQuote(t.link)}`,
          )} # 写后验收：passed=true 才算完成`,
        );
      }
    } else {
      out.push(`${cmdWithCwd(vault, 'nx-kn obsidian scan --json')} # 复查整库未解析双链`);
    }
    out.push('```');
  } else {
    out.push('（未定位到知识库根；先配置 vault。）');
  }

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
