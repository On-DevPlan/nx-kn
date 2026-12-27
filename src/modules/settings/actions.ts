// settings.get / settings.set —— 通用偏好读写（CLI k=v 与 HTTP 裸键同源）。
import { z } from 'zod';
import { action } from '../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../runtime/action-base.js';
import { badInput } from '../../core/errors/index.js';
import * as service from './service.js';

const empty = z.object({});

export class GetSettingsAction extends ActionBase<typeof empty> {
  @action({
    id: 'settings.get',
    cli: ['settings', 'get'],
    http: ['GET', '/api/settings'],
    summary: '读取全部设置（store.json 的 settings 键）',
    input: empty,
    output: z.object({
      status: z.string(),
      settings: z.record(z.string(), z.unknown()),
    }),
    render: (r) => {
      const entries = Object.entries(r.settings || {});
      if (!entries.length) return '（settings 为空——用 settings set 写入）';
      const width = Math.max(...entries.map(([k]) => k.length));
      return entries.map(([k, v]) => `${k.padEnd(width + 2)}${JSON.stringify(v)}`).join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return service.get();
  }
}

const setInput = z.object({
  pairs: z.array(z.string()).optional().describe('CLI 的 k=v 位置参数（可多个）'),
  lang: z.string().optional().describe('语言设置（HTTP 裸键）'),
  theme: z.string().optional().describe('主题设置（HTTP 裸键）'),
  aiCommand: z
    .string()
    .optional()
    .describe('AI 命令（完全自定义：含 {prompt} 占位则替换为提示词，不含则原样执行；如 claude -p {prompt} 或 claude -p "直接执行 nx-kn prompt get…"）'),
});

export class SetSettingsAction extends ActionBase<typeof setInput> {
  @action({
    id: 'settings.set',
    cli: ['settings', 'set'],
    http: ['POST', '/api/settings'],
    summary: '写入设置（CLI 用 k=v 形式，可多个；面板发 JSON 裸键；白名单外的键会被拒绝）',
    restArg: 'pairs',
    input: setInput,
    output: z.object({
      status: z.string(),
      skipped: z.boolean().optional(),
      settings: z.record(z.string(), z.unknown()),
    }),
    render: (r) =>
      r.skipped
        ? '没有要写的键（k=v 形式至少一条）'
        : '已写入（mutateStore 原子落盘）:\n' +
          Object.entries(r.settings || {})
            .map(([k, v]) => `  ${k} = ${JSON.stringify(v)}`)
            .join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    const patch: Record<string, unknown> = {};
    if (Array.isArray(ctx.pairs) && ctx.pairs.length) {
      for (const p of ctx.pairs) {
        const i = String(p).indexOf('=');
        if (i <= 0) {
          throw badInput(`设置项需形如 k=v，收到: ${p}（如: nx-kn settings set theme=dark）`);
        }
        patch[String(p).slice(0, i)] = String(p).slice(i + 1);
      }
    } else {
      for (const k of service.SETTING_KEYS) {
        const v = (ctx as Record<string, unknown>)[k];
        if (v !== undefined) patch[k] = v;
      }
    }
    return service.set({ patch });
  }
}

// 模块的 action 清单（本域只有两 action，无需 codegen 目录）。
export const ACTIONS = [GetSettingsAction, SetSettingsAction];
