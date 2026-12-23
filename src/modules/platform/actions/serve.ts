// serve —— 启动 Web 面板（长驻；http 显式 null = 纯 CLI，面板里没有它的入口）。
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { APP_NAME, DEFAULT_PORT, storePathFromEnv } from '../../../core/paths.js';

const VERSION = (
  JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

const input = z.object({
  port: z.number().optional().describe('HTTP 端口（默认 7881）'),
  'no-open': z.boolean().optional().describe('不自动打开浏览器'),
  'no-watch': z.boolean().optional().describe('不自动启动守护'),
});

export class ServeAction extends ActionBase<typeof input> {
  @action({
    id: 'serve',
    cli: ['serve'],
    http: null,
    summary: '启动 Web 面板（默认 :7881；--port N 改端口；--no-open 不开浏览器；--no-watch 关闭守护；端口上已有本面板则直接打开它；NX_SERVE_NO_OPEN=1 全局不开浏览器）',
    input,
  })
  override async run(ctx: ActionInput<this['_input']>): Promise<never> {
    // 动态 import：server → registry → 本模块，静态引入会在装载期成环。
    const { startServer, shutdownServer } = await import('../../../runtime/server.js');
    const { openBrowser } = await import('../../../core/open.js');
    const { autoOpenEnabled, resolvePortConflict, describeOccupant } = await import('../../../core/serve-port.js');
    const host = '127.0.0.1';
    const desiredPort = ctx.port || DEFAULT_PORT;
    const canOpen = autoOpenEnabled(ctx['no-open'] === true);

    let server: Awaited<ReturnType<typeof startServer>>;
    try {
      server = await startServer({ port: desiredPort, host });
    } catch (err) {
      if (!err || (err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
      const decision = await resolvePortConflict(desiredPort, APP_NAME, host);
      if (decision.action === 'reuse') {
        const addr = `http://${host}:${desiredPort}`;
        console.log(APP_NAME + ' 已在运行：' + addr);
        console.log('直接打开浏览器（不重复启动）；如需重启请先停掉旧实例');
        if (canOpen) openBrowser(addr);
        return new Promise<never>(() => undefined);
      }
      console.log(
        `端口 ${desiredPort} 已被占用（占用者: ${describeOccupant(decision.occupant)}），改用 ${decision.port}`,
      );
      server = await startServer({ port: decision.port, host });
    }

    const bound = server.address();
    const actualPort = typeof bound === 'object' && bound ? bound.port : desiredPort;
    const addr = `http://${host}:${actualPort}`;

    console.log(APP_NAME + ' v' + VERSION);
    console.log(`面板:   ${addr}`);
    console.log(`存储:   ${storePathFromEnv()}`);

    let watchMod: typeof import('../../../modules/kb/watch.js') | null = null;
    if (ctx['no-watch']) {
      console.log('守护:   已关闭（--no-watch）');
    } else {
      try {
        watchMod = await import('../../../modules/kb/watch.js');
        const st = await watchMod.startWatch({
          source: 'serve',
          onEvent: (ev) => console.log('  ' + watchMod!.formatEvent(ev)),
        });
        console.log(`守护:   已启动（${st.vaults.length} 个库 · 面板可开关）`);
      } catch (err) {
        console.log(`守护:   未启动（${(err as { message?: string })?.message || err}）`);
      }
    }

    console.log('CLI:    ' + APP_NAME + ' help（每个按钮都有对应命令，agent 可加 --json）');
    console.log('按 Ctrl+C 停止');

    if (canOpen) openBrowser(addr);

    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      console.log('\n正在停止...');
      void shutdownServer(server).then(() => {
        try {
          watchMod?.stopWatch();
        } catch {
          /* 从没起过守护 */
        }
        process.exit(0);
      });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return new Promise<never>(() => undefined);
  }
}
