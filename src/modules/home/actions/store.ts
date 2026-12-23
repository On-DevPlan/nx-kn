// home.store —— 显示存储路径（可用环境变量覆盖）。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { bootstrap } from '../service.js';

const input = z.object({});

export class StorePathAction extends ActionBase<typeof input> {
  @action({
    id: 'home.store',
    cli: ['store', 'path'],
    http: ['GET', '/api/store'],
    summary: '显示存储路径（可用环境变量覆盖）',
    input,
    render: (r) => `${r.path}    （默认 ${r.default}）`,
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    const b = await bootstrap();
    return { status: 'ok', path: b.storePath, default: b.storeDefault };
  }
}
