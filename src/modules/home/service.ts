// home 域 service：bootstrap / pipeline / formatBytes。
import { readFileSync } from 'node:fs';
import { APP_NAME, APP_DESC, APP_TITLE, STORE_PATH, storePathFromEnv } from '../../core/paths.js';

const VERSION = (
  JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

export interface CommandEntryLike {
  id: string;
  module: string;
  command: string;
  usage: string;
  http: { method: string; path: string } | null;
  summary?: string;
}

export async function bootstrap(): Promise<{
  app: { name: string; title: string; description: string; version: string };
  storePath: string;
  storeDefault: string;
  commands: CommandEntryLike[];
}> {
  const { commandTable } = await import('./commands.js');
  return {
    app: { name: APP_NAME, title: APP_TITLE, description: APP_DESC, version: VERSION },
    storePath: storePathFromEnv(),
    storeDefault: STORE_PATH,
    commands: (await commandTable()) as CommandEntryLike[],
  };
}

export function formatBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export async function pipeline({
  rebuild,
  target,
  name,
}: { rebuild?: boolean; target?: string; name?: string } = {}) {
  const crawlSvc = await import('../crawl/service.js');
  const crawlOps = await import('../crawl/ops.js');
  const kbOps = await import('../kb/ops.js');
  const started = Date.now();
  const steps: Array<Record<string, unknown>> = [];

  let scope: string | null = name ? String(name) : null;
  if (!scope && target !== undefined && target !== null && target !== '') {
    const t = String(target);
    const byName = (await crawlSvc.storedSources()).find((s) => s.name === t);
    if (byName) {
      scope = byName.name;
      steps.push({ id: 'register', status: 'ok', result: { name: byName.name, added: false } });
    } else {
      try {
        const reg = await crawlSvc.ensureSource({ url: t });
        scope = reg.name;
        steps.push({ id: 'register', status: 'ok', result: reg });
      } catch (e) {
        steps.push({ id: 'register', status: 'failed', error: (e as Error).message, code: (e as { code?: string }).code });
      }
    }
  }
  const registerFailed = steps.some((s) => s.id === 'register' && s.status === 'failed');

  const list = await crawlSvc.list();
  if (registerFailed) {
    steps.push({ id: 'crawl', status: 'skipped', note: '登记失败，跳过抓取' });
  } else if (!list.count) {
    steps.push({ id: 'crawl', status: 'skipped', note: '没有采集源' });
  } else {
    try {
      steps.push({ id: 'crawl', status: 'ok', result: await crawlOps.run({ name: scope || undefined, rebuild: !!rebuild }) });
    } catch (e) {
      steps.push({ id: 'crawl', status: 'failed', error: (e as Error).message, code: (e as { code?: string }).code });
    }
  }

  const st = await kbOps.status({});
  if (!st.configured) {
    steps.push({ id: 'index', status: 'skipped', note: '没有知识库' });
  } else if (!st.totals || !st.totals.vaults) {
    steps.push({
      id: 'index',
      status: 'skipped',
      note: st.totals?.standby
        ? `${st.totals.standby} 个库都是抓取产物、与源库内容重叠，默认不参与检索`
        : '没有可索引的库',
    });
  } else {
    try {
      steps.push({ id: 'index', status: 'ok', result: await kbOps.index({ rebuild: !!rebuild }) });
    } catch (e) {
      steps.push({ id: 'index', status: 'failed', error: (e as Error).message, code: (e as { code?: string }).code });
    }
  }

  const failed = steps.filter((s) => s.status === 'failed');
  return {
    status: failed.length ? 'failed' : 'ok',
    steps,
    elapsedMs: Date.now() - started,
    hint: `检索：${APP_NAME} query "问题"`,
  };
}
