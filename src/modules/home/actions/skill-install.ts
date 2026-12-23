// home.skillInstall —— 安装 skill、整组 skill 或全部 skill。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import * as skills from '../../../core/skills/index.js';

const input = z.object({
  name: z.string().optional().describe('要安装的 skill 名（与 --group / --all 互斥）'),
  all: z.boolean().optional().describe('装 assets/ 下全部 skill（隐式覆盖，不需要 --force）'),
  group: z.string().optional().describe('group 名（与位置参数 [name] 互斥）'),
  to: z.string().optional().describe('安装目标目录（缺省 ~/.claude/skills）'),
  force: z.boolean().optional().describe('目标已存在且内容不同时强制覆盖'),
});

export class SkillInstallAction extends ActionBase<typeof input> {
  @action({
    id: 'home.skillInstall',
    cli: ['skill', 'install'],
    http: ['POST', '/api/skill/install'],
    summary: '把随包 skill 装到 ~/.claude/skills；[name] / --group 二选一（都不传 = 默认）；--all 装全部并直接覆盖',
    args: ['name'],
    input,
    render: (r) => {
      if (r.all) {
        const lines = [`已装全部 ${r.count} 个 skill：`];
        for (const s of r.skills || []) {
          if (s.conflict) lines.push(`  · ${s.skill}：冲突 ${s.path}`);
          else if (s.skipped) lines.push(`  · ${s.skill}：已是最新 ${s.path}`);
          else lines.push(`  · ${s.skill}：${s.replaced ? '已替换' : s.installed ? '已安装' : '完成'} ${s.path}`);
        }
        return lines.join('\n');
      }
      if (r.group === null) {
        if (r.skipped) return `已是最新: ${r.path}`;
        if (r.status === 'conflict') return `冲突: ${r.path}（${r.count} 个文件不同；确认覆盖加 --force）`;
        return `${r.replaced ? '已替换' : '已安装'}: ${r.path}（${r.files ?? 0} 个文件）`;
      }
      const lines = [`已装 group: ${r.group}（${(r.skills || []).length} 个 skill）`];
      for (const s of r.skills || []) {
        if (s.conflict) lines.push(`  · ${s.skill}：冲突 ${s.path}`);
        else if (s.skipped) lines.push(`  · ${s.skill}：已是最新 ${s.path}`);
        else lines.push(`  · ${s.skill}：${s.replaced ? '已替换' : s.installed ? '已安装' : '完成'} ${s.path}`);
      }
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return skills.runInstall({
      name: ctx.name,
      group: ctx.group,
      all: ctx.all,
      to: ctx.to,
      force: ctx.force,
    });
  }
}
