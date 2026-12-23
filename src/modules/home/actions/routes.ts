// home.routes —— CLI 命令 ↔ HTTP 路由的对照表。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';

const input = z.object({});

export class RoutesAction extends ActionBase<typeof input> {
  @action({
    id: 'home.routes',
    cli: ['routes'],
    http: ['GET', '/api/routes'],
    summary: '列出 CLI 命令与 HTTP 路由的对照表',
    input,
    render: (r) => {
      const lines = [`共 ${r.count} 条命令（CLI ↔ HTTP 对照）`, ''];
      const width = Math.max(...r.routes.map((x: { cli: string }) => x.cli.length));
      for (const x of r.routes) {
        lines.push('  ' + x.cli.padEnd(width + 2) + (x.http || '(仅 CLI)') + '   ' + (x.summary || ''));
      }
      return lines.join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    const { commandTable } = await import('../commands.js');
    const table = await commandTable();
    return {
      status: 'ok',
      count: table.length,
      routes: table.map((c) => ({
        id: c.id,
        module: c.module,
        cli: c.command,
        http: c.http ? `${c.http.method} ${c.http.path}` : null,
        summary: c.summary,
      })),
    };
  }
}
