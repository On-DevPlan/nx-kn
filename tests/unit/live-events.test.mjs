// 变更通知标准（events/SSE）行为测试：store 写入 → publish → SSE 帧。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = mkdtempSync(join(tmpdir(), 'kn-live-'));
process.env.NX_KN_STORE = join(DIR, 'store.json');

test('store 写入即广播：save/mutate 成功落盘后 publish(topic)', async () => {
  const { subscribe } = await import('../../src/core/events.ts');
  const { saveStore, mutateStore } = await import('../../src/core/store.ts');
  const got = [];
  const off = subscribe((topic) => got.push(topic));
  const p = join(DIR, 't1.json');
  await saveStore({ version: 1, settings: { theme: 'light' } }, p);
  await mutateStore((s) => { s.version = 2; }, p);
  off();
  assert.deepEqual(got, ['store', 'store']);
  await assert.rejects(() => mutateStore(() => { throw new Error('boom'); }, p));
  assert.equal(got.length, 2);
});

test('每条 CLI 路径（含别名）都能被运行器解析回它自己', async () => {
  const { registry } = await import('../../src/runtime/registry.ts');
  const { resolveCommand } = await import('../../src/runtime/cli.ts');
  const { cliPathsOf } = await import('../../src/runtime/spec.ts');

  for (const a of registry.actions) {
    for (const path of cliPathsOf(a)) {
      const hit = resolveCommand(registry.actions, path);
      assert.ok(hit, `${path.join(' ')} 解析不到命令`);
      assert.equal(hit.cmd.id, a.id, `别名 ${path.join(' ')} 被抢：解析到 ${hit.cmd.id}`);
      assert.deepEqual(hit.rest, []);
    }
  }
  const kbWatch = registry.actions.find((a) => a.id === 'kb.watch');
  assert.ok(kbWatch, 'kb.watch action 未注册');
  assert.deepEqual(cliPathsOf(kbWatch), [['watch'], ['kb', 'watch']]);
});

test('SSE：连接帧 + 写入推送 changed 帧 + 断开清理', async () => {
  const { startServer } = await import('../../src/runtime/server.ts');
  const { subscriberCount } = await import('../../src/core/events.ts');

  const server = await startServer({ port: 0, host: '127.0.0.1' });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(base + '/api/events', { headers: { accept: 'text/event-stream' } });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type').includes('text/event-stream'));
    const reader = res.body.getReader();
    const dec = new TextDecoder();

    let buf = '';
    while (!buf.includes(': connected')) {
      const { value, done } = await reader.read();
      assert.ok(!done, '连接被提前关闭');
      buf += dec.decode(value);
    }
    assert.ok(buf.includes('retry: 3000'), '缺断线重连提示帧');
    assert.ok(subscriberCount() >= 1, 'SSE 连接没有挂上总线订阅');

    const r2 = await fetch(base + '/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    assert.equal(r2.status, 200);

    let sse = buf;
    const deadline = Date.now() + 5000;
    while (!sse.includes('event: changed') && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      sse += dec.decode(value);
    }
    assert.ok(sse.includes('event: changed'), '没收到 changed 帧');
    assert.ok(sse.includes(`data: ${JSON.stringify({ topic: 'store' })}`), 'changed 帧的 topic 不对');

    const before = subscriberCount();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(subscriberCount() < before, '断开后订阅没有清理');
  } finally {
    server.close();
    rmSync(DIR, { recursive: true, force: true });
  }
});
