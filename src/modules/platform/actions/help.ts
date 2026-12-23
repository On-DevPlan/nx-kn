// help —— 显示帮助（可跟模块名 / 命令组 / 完整命令，如 nx-kn help home）。
//
// 走标准 action 形态：--json 时 emit 会序列化返回的条目，
// 于是 `help --json` 输出的是可解析的命令表而非帮助文本。
//
// 三级渐进披露的渲染在 runtime/help.ts；这里只做「取命令表 + 按主题过滤」。
// 主题命中单条命令时（`help greet`）渲染详情，与 `<命令> --help` 同一份渲染。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { helpEntries, renderHelp, type CommandEntry } from '../../../runtime/help.js';

/** help 的入参契约。 */
const input = z.object({
  topic: z.array(z.string()).optional().describe('模块名 / 命令组 / 命令路径（多段，如 skill install）'),
  all: z.boolean().optional().describe('打印全部命令（全表，供 grep）'),
});

export class HelpAction extends ActionBase<typeof input> {
  @action({
    id: 'help',
    cli: ['help'],
    http: null,
    summary: '显示帮助：概览 / 模块 / 单条命令（--all 看全表；同 nx-kn <命令> --help）',
    // topic 是**位置参数**（`help home`）：zod 通道里位置性由 args 声明，
    // 漏写就会变成「多余的参数」；restArg 让 `help skill install` 两段都收进来。
    args: ['topic'],
    restArg: 'topic',
    input,
    render: async (entries, ctx) => {
      const c = ctx as { topic?: string[]; all?: boolean } | undefined;
      const topic = c?.topic?.join(' ').trim();
      // 无主题 = 概览（不是 15 条平铺）；`help --all` 才是全表。
      if (!topic) return renderHelp(entries as CommandEntry[], { all: c?.all === true, overview: c?.all !== true });
      // 单条主题（help greet）走详情，与 `<命令> --help` 同一份渲染——
      // pool 传全表，详情里的「同组」才有内容。
      const { cliApp } = await import('../../../runtime/cli.js');
      return renderHelp(entries as CommandEntry[], {
        all: c?.all === true,
        label: topic,
        pool: cliApp.entries,
      });
    },
  })
  override async run(ctx: ActionInput<this['_input']>): Promise<CommandEntry[]> {
    // 动态 import cli：registry 静态依赖本模块，静态引入 CliApp 会形成循环。
    const { cliApp } = await import('../../../runtime/cli.js');
    const entries = cliApp.entries;
    const topic = ctx.topic?.join(' ').trim();
    return helpEntries(topic, entries);
  }
}
