// codegen apiclient 的新鲜度与覆盖对账。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { registry } = await import('../../src/runtime/registry.ts');
const { generateClientSource, generateTreeJson } = await import('../../src/runtime/codegen.ts');

const zodActions = registry.actions.filter((a) => Array.isArray(a.fields));

test('单通道：全部 action（业务 + 平台）都是 @action 收集的 zod 契约', () => {
  const ids = zodActions.map((a) => a.id);
  for (const id of [
    'api.doc',
    'events',
    'help',
    'home.bootstrap',
    'home.health',
    'home.routes',
    'settings.get',
    'settings.set',
    'kb.query',
    'kb.status',
    'obsidian.get',
    'obsidian.scan',
    'crawl.list',
    'system.contract',
  ]) {
    assert.ok(ids.includes(id), `缺 action ${id}`);
  }
  assert.equal(registry.actions.length, zodActions.length);
});

test('生成物与 registry 逐字节一致（改声明必须 pnpm gen:api）', () => {
  const lf = (s) => s.replace(/\r\n/g, '\n');
  const generatedPath = join(ROOT, 'src', 'web', 'frontend', 'api', 'client.generated.ts');
  assert.equal(
    lf(readFileSync(generatedPath, 'utf8')),
    lf(generateClientSource(zodActions)),
    'client.generated.ts 过期——运行 pnpm gen:api 重新生成',
  );
  const treePath = join(ROOT, 'src', 'web', 'frontend', 'api', 'cli-tree.json');
  assert.equal(
    lf(readFileSync(treePath, 'utf8')),
    lf(generateTreeJson(zodActions)),
    'cli-tree.json 过期——运行 pnpm gen:api 重新生成',
  );
});

test('生成物覆盖每条带 HTTP 的 zod action（stream 除外）', () => {
  const src = readFileSync(join(ROOT, 'src', 'web', 'frontend', 'api', 'client.generated.ts'), 'utf8');
  for (const a of zodActions) {
    if (!a.http || a.stream) continue;
    assert.ok(src.includes(`action: ${a.id}`), `生成物缺 ${a.id} 的方法`);
  }
});

test('zod 解析：布尔字符串不翻转（z.coerce.boolean 的坑被绕开）', async () => {
  const set = zodActions.find((a) => a.id === 'settings.set');
  const { normalizeCliValue, parseInput } = await import('../../src/runtime/zod-bridge.ts');
  const parsed = parseInput(
    set.input,
    { theme: 'dark', lang: normalizeCliValue({ name: 'lang', kind: 'string', positional: false, required: false }, 'zh') },
    'nx-kn settings set',
  );
  assert.equal(parsed.theme, 'dark');
  assert.equal(parsed.lang, 'zh');
});
