// settings 域：白名单读写 + CLI k=v / HTTP 裸键两条路径。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function withStore() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-settings-'));
  process.env.NX_KN_STORE = join(dir, 'store.json');
}

test('settings: set/get 往返（白名单内）', async () => {
  withStore();
  const { GetSettingsAction, SetSettingsAction } = await import('../../src/modules/settings/actions.ts');
  const { container } = await import('../../src/runtime/container.ts');
  const get = new GetSettingsAction(container);
  const set = new SetSettingsAction(container);
  const r = await set.run({ pairs: ['theme=dark', 'lang=zh'] });
  assert.equal(r.status, 'ok');
  assert.equal(r.settings.theme, 'dark');
  const g = await get.run({});
  assert.equal(g.settings.theme, 'dark');
  assert.equal(g.settings.lang, 'zh');
});

test('settings: 白名单外的键被拒绝', async () => {
  withStore();
  const { SetSettingsAction } = await import('../../src/modules/settings/actions.ts');
  const { container } = await import('../../src/runtime/container.ts');
  const set = new SetSettingsAction(container);
  await assert.rejects(() => set.run({ pairs: ['hacker=yes'] }), /未知的设置键/);
});

test('settings: 空 patch → skipped（不是错误）', async () => {
  withStore();
  const { SetSettingsAction } = await import('../../src/modules/settings/actions.ts');
  const { container } = await import('../../src/runtime/container.ts');
  const set = new SetSettingsAction(container);
  const r = await set.run({});
  assert.equal(r.status, 'ok');
  assert.equal(r.skipped, true);
});
