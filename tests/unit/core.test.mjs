// 单元测试：存储事务 + 路径常量 + zg 可选回退。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function withStore() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-unit-'));
  process.env.NX_KN_STORE = join(dir, 'store.json');
  return dir;
}

test('store: 读-改-写事务把字段持久化', async () => {
  withStore();
  const { store } = await import('../../src/core/store.ts');
  await store.mutate((s) => {
    s.foo = 'bar';
  });
  const s = await store.load();
  assert.equal(s.foo, 'bar');
});

test('store: 事务函数抛错则不落盘', async () => {
  withStore();
  const { store } = await import('../../src/core/store.ts');
  await assert.rejects(
    store.mutate((s) => {
      s.baz = 1;
      throw new Error('boom');
    }),
  );
  const s = await store.load();
  assert.equal(s.baz, undefined);
});

test('paths: 常量已由模板渲染成形', async () => {
  const paths = await import('../../src/core/paths.ts');
  assert.equal(paths.APP_NAME, 'nx-kn');
  assert.ok(paths.DEFAULT_PORT > 0);
  assert.match(paths.STORE_ENV, /_STORE$/);
});

test('zg 可选：NX_KN_ZG=off 时 probe 报未启用；内置关键词检索能直接搜 vault', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-fallback-'));
  mkdirSync(join(dir, 'notes'));
  writeFileSync(join(dir, 'notes', 'a.md'), '# 登录超时\n\n登录页提示超时，排查记录见下。\n', 'utf8');
  const { zgEnabled, probe } = await import('../../src/core/zg.ts');
  const { fallbackQuery } = await import('../../src/core/fallback-search.ts');
  const prev = process.env.NX_KN_ZG;
  process.env.NX_KN_ZG = 'off';
  try {
    assert.equal(zgEnabled(), false);
    const p = await probe();
    assert.equal(p.installed, false);
    assert.equal(p.enabled, false);
  } finally {
    if (prev === undefined) delete process.env.NX_KN_ZG;
    else process.env.NX_KN_ZG = prev;
  }
  const r = fallbackQuery({ dir, text: '登录超时', limit: 5 });
  assert.ok(r.hits.length >= 1);
  assert.equal(r.hits[0].path, 'notes/a.md');
  assert.ok(r.hits[0].snippet.includes('登录'));
});
