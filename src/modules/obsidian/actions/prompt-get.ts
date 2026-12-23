// obsidian.promptGet —— 精简版红链修复提示词（PROMPT.md）+ 知识库根现场。
//
// `nx-kn prompt get` 输出短的流程/要求 + 基于知识库根现算的执行上下文：
// 工作目录 / 未解析红链（出处、RPress 目标、frontmatter）/ 自带 cd 的校验命令，
// 远程 agent 直接「执行 nx-kn prompt get 然后照做」即可，不用装 skill、不用先找库。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import * as promptSvc from '../prompt.js';

const input = z.object({
  vault: z.string().optional().describe('知识库 / vault 根绝对路径（缺省：obsidian 配置 → 环境变量 → 第一个含 .obsidian 的 kb 登记库 → cwd 上溯）'),
});

export class PromptGetAction extends ActionBase<typeof input> {
  @action({
    id: 'obsidian.promptGet',
    cli: ['prompt', 'get'],
    http: ['GET', '/api/prompt'],
    summary:
      '输出精简版红链修复提示词（流程/要求，约一屏）+ 知识库根现算上下文（工作目录、未解析红链/目标/frontmatter、自带 cd 的校验命令）',
    input,
    render: (r: { prompt?: string }) => r.prompt ?? '',
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return promptSvc.buildRepairPrompt({ flagVault: ctx.vault });
  }
}
