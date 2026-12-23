// home.health —— 自检：存储可读、命令表可生成。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { loadStore, storeRecovery } from '../../../core/store.js';

const input = z.object({});

export class HealthAction extends ActionBase<typeof input> {
  @action({
    id: 'home.health',
    cli: ['health'],
    http: ['GET', '/api/health'],
    summary: '自检：存储可读、命令表可生成',
    input,
    render: (r) =>
      [
        `status: ${r.status} · commands: ${r.commands} · store: ${r.storePath}`,
        r.recovery ? `上次存储损坏已隔离: ${r.recovery.backup}（原因: ${r.recovery.reason}）` : null,
      ]
        .filter((x): x is string => !!x)
        .join('\n'),
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    const { commandTable } = await import('../commands.js');
    const table = await commandTable();
    await loadStore();
    return {
      status: 'ok',
      commands: table.length,
      storePath: (await import('../../../core/paths.js')).storePathFromEnv(),
      recovery: storeRecovery(),
    };
  }
}
