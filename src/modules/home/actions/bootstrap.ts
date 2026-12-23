// home.bootstrap —— 一次取齐面板启动所需的全部上下文。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { bootstrap } from '../service.js';

const input = z.object({});

export class BootstrapAction extends ActionBase<typeof input> {
  @action({
    id: 'home.bootstrap',
    cli: ['bootstrap', 'show'],
    http: ['GET', '/api/bootstrap'],
    summary: '一次取齐面板启动所需的全部上下文',
    input,
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return bootstrap();
  }
}
