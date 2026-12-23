// system.contract —— 契约快照端点：`GET /api/contract`（CLI：`contract`）。
// 端侧「我这份生成物还认不认得服务端」的唯一依据：hash 对账。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { contractSnapshot } from '../../../core/contract-snapshot.js';

const input = z.object({});

const output = z.object({
  app: z.string(),
  version: z.string(),
  hash: z.string().describe('契约指纹（stableStringify 的 sha256 前 16 位）'),
  actions: z.array(
    z.object({
      id: z.string(),
      http: z.string().nullable().describe('`METHOD /path`；纯 CLI 命令为 null'),
      summary: z.string().optional(),
      output: z.unknown().describe('出参类型树（IR 原样透传，端侧通常不解析）'),
    }),
  ),
});

export class ContractAction extends ActionBase<typeof input> {
  @action({
    id: 'system.contract',
    cli: ['contract'],
    http: ['GET', '/api/contract'],
    summary: '契约快照：带 output 的 action + 指纹（端侧据此对账自己是不是旧契约）',
    input,
    output,
    render: (r) => `契约 ${r.hash} · ${r.app} ${r.version} · ${r.actions.length} 个 action`,
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    const snap = contractSnapshot();
    if (!snap) {
      throw new Error('契约快照尚未发布：请通过 registry / 服务启动后再调用 contract');
    }
    return snap;
  }
}
