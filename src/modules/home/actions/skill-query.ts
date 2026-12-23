// home.skillList / home.skillGroups / home.skillGet：纯 CLI 的 skill 查询与导出。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { badInput } from '../../../core/errors/index.js';
import * as skills from '../../../core/skills/index.js';
import * as skillGet from '../../../core/skills/get.js';

const empty = z.object({});

export class SkillListAction extends ActionBase<typeof empty> {
  @action({
    id: 'home.skillList',
    cli: ['skill', 'list'],
    http: null,
    summary: '列出可装的 skill / group（含默认 install 标记；groups.json 缺失时降级到目录扫描）',
    input: empty,
    render: (r) => {
      const lines: string[] = ['可装的 skill:'];
      const names = new Set<string>();
      for (const g of r.groups) for (const s of g.skills) names.add(s);
      if (!names.size) lines.push('  (无)');
      for (const s of names) {
        const isDefault = r.groups.some((g: { isDefault: boolean; skills: string[] }) => g.isDefault && g.skills.includes(s));
        lines.push(`  * ${s}${isDefault ? '  （默认 install）' : ''}`);
      }
      lines.push('', '可装的 group:');
      if (!r.groups.length) lines.push('  (无)');
      for (const g of r.groups) {
        lines.push(`  * ${g.name}${g.isDefault ? '  （默认 install）' : ''}`);
      }
      if (r.source !== 'manifest') lines.push('', `注：groups.json 不可用，本次用目录扫描兜底（source=${r.source}）`);
      return lines.join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return skills.runList();
  }
}

const groupsInput = z.object({});

export class SkillGroupsAction extends ActionBase<typeof groupsInput> {
  @action({
    id: 'home.skillGroups',
    cli: ['skill', 'groups'],
    http: null,
    summary: '列出可装的 group（key + skill 名列表 + summary）',
    input: groupsInput,
    render: (r) => {
      if (!r.groups.length) return '可装的 group: (无)';
      const lines = ['可装的 group:'];
      for (const g of r.groups) {
        lines.push(`  * ${g.name}${g.isDefault ? '  （默认 install）' : ''}  → ${g.skills.join(', ')}`);
        if (g.summary) lines.push(`    ${g.summary}`);
      }
      if (r.source !== 'manifest') lines.push('', `注：groups.json 不可用，本次用目录扫描兜底（source=${r.source}）`);
      return lines.join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return skills.runGroups();
  }
}

const getInput = z.object({
  ref: z.string().optional().describe('skill 内文档引用（缺省 SKILL.md）'),
  name: z.string().optional().describe('skill 名（缺省 nx-kn）'),
  group: z.string().optional().describe('group 名（与 name 互斥）'),
  to: z.string().optional().describe('安装目标目录（缺省 ~/.claude/skills）'),
  force: z.boolean().optional().describe('目标已存在且内容不同时强制覆盖'),
});

export class SkillGetAction extends ActionBase<typeof getInput> {
  @action({
    id: 'home.skillGet',
    cli: ['skill', 'get'],
    http: null,
    summary: '导出 skill 上下文（prefix + 文档 + install 状态，供外部 agent 复制）',
    args: ['ref'],
    input: getInput,
    render: async (r) => {
      const { skillGetPrefix, installStatusLine } = await import('../../../core/skills/get.js');
      return [skillGetPrefix(r.skillName, r.ref), r.content, '', installStatusLine(r.install)].join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    if (ctx.group && ctx.name) throw badInput('--group 与 [name] 互斥；二选一');
    let name = ctx.name;
    if (ctx.group) {
      const r = await skills.runGroups();
      const g = r.groups.find((x) => x.name === ctx.group);
      if (!g) throw badInput(`未知 group: ${ctx.group}（可用: ${r.groups.map((x) => x.name).join(', ') || '(无)'}）`);
      name = g.skills[0];
    }
    return skillGet.getSkill(name || 'nx-kn', { ref: ctx.ref, to: ctx.to, force: ctx.force });
  }
}
