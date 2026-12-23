// obsidian 域：未解析双链修复（RPress 文件夹语法）与 AI 命令触发。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import * as repairSvc from '../repair.js';
import * as aiSvc from '../ai.js';

const repairInput = z.object({
  link: z.string().optional().describe('只修这一个未解析双链（缺省 = 全部）'),
  source: z.string().optional().describe('只在出自这个文件的链接里修（相对 vault 根）'),
  'dry-run': z.boolean().optional().describe('只预演，不写任何文件'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianRepairAction extends ActionBase<typeof repairInput> {
  @action({
    id: 'obsidian.repair',
    cli: ['obsidian', 'repair'],
    http: ['POST', '/api/obsidian/repair'],
    summary:
      '按 RPress 文件夹语法补全未解析双链：出处 A 文档 → 建 A/ 目录 → 写 A/<链接>.md（自动 frontmatter）',
    args: ['link'],
    input: repairInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      dryRun: z.boolean(),
      unresolved: z.number(),
      count: z.number(),
      created: z.number(),
      planned: z.number(),
      targets: z.array(
        z.object({
          link: z.string(),
          source: z.string(),
          target: z.string(),
          created: z.boolean(),
          reason: z.string().optional(),
        }),
      ),
      skipped: z.array(
        z.object({
          link: z.string(),
          source: z.string(),
          target: z.string(),
          created: z.boolean(),
          reason: z.string().optional(),
        }),
      ),
      note: z.string(),
    }),
    render: (r) => {
      const lines = [
        `vault: ${r.vault}`,
        `未解析 ${r.unresolved} 个 · ${r.dryRun ? '将创建' : '已创建'} ${r.count} 个目标`,
      ];
      for (const t of r.targets) {
        lines.push(`  ${r.dryRun ? 'plan' : 'ok  '} [[${t.link}]] ← ${t.source}  →  ${t.target}`);
      }
      for (const t of r.skipped) lines.push(`  skip [[${t.link}]] → ${t.target}（${t.reason || '已存在'}）`);
      lines.push('', r.note);
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return repairSvc.repair({
      link: ctx.link,
      source: ctx.source,
      dryRun: ctx['dry-run'],
      flagVault: ctx.vault,
    });
  }
}

const aiInput = z.object({
  prompt: z.string().optional().describe('自定义提示词（缺省 = 按 repair skill 生成一段修复指令）'),
  file: z.string().optional().describe('优先处理的笔记路径（相对 vault 根）'),
  link: z.string().optional().describe('优先处理的未解析双链'),
  timeout: z.number().optional().describe('超时秒数（默认 600，上限 3600）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianAiAction extends ActionBase<typeof aiInput> {
  @action({
    id: 'obsidian.ai',
    cli: ['obsidian', 'ai'],
    http: ['POST', '/api/obsidian/ai'],
    summary:
      '按 settings.aiCommand 起一个 AI 子进程执行修复（如 claude -p {prompt}）；返回命令、退出码与输出摘录',
    input: aiInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string().nullable(),
      command: z.string(),
      exitCode: z.number(),
      ok: z.boolean(),
      elapsedMs: z.number(),
      stdout: z.string(),
      stderr: z.string(),
      error: z.string().nullable(),
      prompt: z.string(),
    }),
    render: (r) =>
      [
        `命令: ${r.command}`,
        `退出码 ${r.exitCode} · ${r.ok ? '成功' : '失败'} · ${(r.elapsedMs / 1000).toFixed(1)}s`,
        r.stdout ? `输出:\n${r.stdout}` : null,
        r.stderr ? `错误输出:\n${r.stderr}` : null,
        r.error ? `错误: ${r.error}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return aiSvc.ai({
      prompt: ctx.prompt,
      file: ctx.file,
      link: ctx.link,
      timeout: ctx.timeout,
      flagVault: ctx.vault,
    });
  }
}
