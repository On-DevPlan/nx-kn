// home 域 service：bootstrap / formatBytes。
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
