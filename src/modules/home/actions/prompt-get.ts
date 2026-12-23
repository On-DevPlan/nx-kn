// home.promptGet —— 内嵌的 kn-obsidian-repair-unresolved-links 标准 SOP。
//
// `nx-kn prompt get` 把随包 skill 的原文（SKILL.md + references/** + scripts/**）
// 原样吐出来，远程 agent 直接「执行 nx-kn prompt get 然后照 SOP 做」即可，不用装 skill。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import * as prompts from '../../../core/skills/prompt.js';

const input = z.object({});

export class PromptGetAction extends ActionBase<typeof input> {
  @action({
    id: 'home.promptGet',
    cli: ['prompt', 'get'],
    http: ['GET', '/api/prompt'],
    summary:
      '原样输出内嵌的 kn-obsidian-repair-unresolved-links 标准 SOP（含 references/** 与 scripts/**），可直接喂给 claude -p 按 SOP 执行',
    input,
    render: (r: { prompt?: string }) => r.prompt ?? '',
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return prompts.buildEmbeddedPrompt();
  }
}
