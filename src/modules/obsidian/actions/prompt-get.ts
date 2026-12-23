// obsidian.promptGet —— 内嵌的 kn-obsidian-repair-unresolved-links 标准 SOP + 知识库根现场。
//
// `nx-kn prompt get` 把随包 skill 原文与「基于知识库根现算的执行上下文」原样吐出来：
// 工作目录 / 规范文档路径 / 未解析红链（出处行、RPress 目标、frontmatter）/ 已带 cd 的脚本，
// 远程 agent 直接「执行 nx-kn prompt get 然后照 SOP 做」即可，不用装 skill、不用先找库。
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
      '输出内嵌的 kn-obsidian-repair-unresolved-links 标准 SOP（含 references/scripts）+ 知识库根现算上下文（工作目录、规范路径、未解析红链/目标/frontmatter、自带 cd 的脚本）',
    input,
    render: (r: { prompt?: string }) => r.prompt ?? '',
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return promptSvc.buildRepairPrompt({ flagVault: ctx.vault });
  }
}
