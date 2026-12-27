// AI 触发链路：命令分词 / 提示词占位 / 子进程执行 / obsidian.ai 服务。
//
// 这组测试钉的是「按钮运行 AI 命令」在服务端的全部约定：
// - 配置串支持普通命令行（引号感知）与 JSON 数组两种写法，执行走 argv + shell:false；
// - 命令完全自定义：{prompt} 占位被替换，没有占位则原样执行（不追加提示词）；
// - 子进程：成功 / 非零退出 / 找不到命令 / 超时 / 输出超限都有确定结果；
// - obsidian.ai：未配置时报 badInput；默认提示词指向 RPress 修复；cwd 落在 vault。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache } from '../../src/core/store.ts';
import { applyPrompt, displayArgv, runCommand, tokenizeCommand } from '../../src/core/ai-command.ts';
import * as aiSvc from '../../src/modules/obsidian/ai.ts';
import * as settings from '../../src/modules/settings/service.ts';

function tmpEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-ai-'));
  process.env.NX_KN_STORE = join(dir, 'store.json');
  delete process.env.NX_OBSIDIAN_VAULT;
  clearCache();
  return dir;
}

function fakeVault() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-ai-vault-'));
  mkdirSync(join(dir, '.obsidian'));
  writeFileSync(join(dir, 'A.md'), '# A\n\n[[bbb]]\n', 'utf8');
  return dir;
}

/** 用当前 node 可执行文件的 argv 拼一条 JSON 数组命令（跨平台、路径带空格也稳）。 */
function nodeCommand(args) {
  return JSON.stringify([process.execPath, ...args]);
}

test('tokenizeCommand：普通命令行 / 引号 / JSON 数组 / 非法 JSON 回退', () => {
  assert.deepEqual(tokenizeCommand('claude -p {prompt}'), ['claude', '-p', '{prompt}']);
  assert.deepEqual(
    tokenizeCommand('"C:\\Program Files\\claude.exe" -p "hello world"'),
    ['C:\\Program Files\\claude.exe', '-p', 'hello world'],
  );
  assert.deepEqual(tokenizeCommand("claude -p 'a b' --flag"), ['claude', '-p', 'a b', '--flag']);
  assert.deepEqual(
    tokenizeCommand('["claude.exe", "-p", "{prompt}"]'),
    ['claude.exe', '-p', '{prompt}'],
  );
  // 以 [ 开头但不是合法 JSON 数组 → 当普通命令行分词
  assert.deepEqual(tokenizeCommand('[claude -p x]'), ['[claude', '-p', 'x]']);
  assert.deepEqual(tokenizeCommand('   '), []);
});

test('applyPrompt：替换 {prompt}；没有占位则原样返回（命令完全自定义，不追加）', () => {
  assert.deepEqual(
    applyPrompt(['claude', '-p', '{prompt}'], '修红链'),
    ['claude', '-p', '修红链'],
  );
  assert.deepEqual(applyPrompt(['claude', '-p'], '修红链'), ['claude', '-p']);
  // 只替换 token 整体匹配，不碰字符串内部
  assert.deepEqual(applyPrompt(['x{key}'], 'p'), ['x{key}']);
});

test('displayArgv：含空格/引号的参数加引号并转义', () => {
  assert.equal(displayArgv(['claude', '-p', 'fix it']), 'claude -p "fix it"');
  assert.equal(displayArgv(['a"b']), '"a\\"b"');
});

test('runCommand：成功返回 stdout/stderr，非零退出 ok=false', async () => {
  const ok = await runCommand(
    [process.execPath, '-e', 'console.log("out"); console.error("err")'],
    { timeoutMs: 10_000 },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /out/);
  assert.match(ok.stderr, /err/);
  assert.equal(ok.error, undefined);

  const bad = await runCommand([process.execPath, '-e', 'process.exit(3)'], { timeoutMs: 10_000 });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 3);
  assert.equal(bad.error, undefined);
});

test('runCommand：子进程 stdin 立即 EOF（读 stdin 的 CLI 不会等 3 秒报 no stdin data）', async () => {
  const started = Date.now();
  const r = await runCommand(
    [
      process.execPath,
      '-e',
      'process.stdin.resume();process.stdin.on("end",()=>{console.log("EOF");process.exit(0)});' +
        'setTimeout(()=>{console.log("HUNG");process.exit(3)},2500)',
    ],
    { timeoutMs: 10_000 },
  );
  assert.equal(r.ok, true);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /EOF/);
  assert.ok(Date.now() - started < 2000, 'stdin 应立即 EOF，不能等子进程的 2.5s 兜底');
});

test('runCommand：空命令 / 找不到命令 / 超时 / 输出超限都有确定结果', async () => {
  const empty = await runCommand([]);
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 127);
  assert.match(empty.error || '', /命令为空/);

  const missing = await runCommand(['nx-kn-不存在的命令-xyz']);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 127);
  assert.match(missing.error || '', /找不到命令/);

  const slow = await runCommand(
    [process.execPath, '-e', 'setTimeout(() => {}, 5000)'],
    { timeoutMs: 150 },
  );
  assert.equal(slow.ok, false);
  assert.equal(slow.code, 124);
  assert.match(slow.error || '', /超时/);

  const big = await runCommand(
    [process.execPath, '-e', 'process.stdout.write("x".repeat(5000))'],
    { timeoutMs: 10_000, maxBytes: 100 },
  );
  assert.equal(big.ok, false);
  assert.match(big.error || '', /输出超过/);
});

test('obsidian.ai：未配置 aiCommand 时拒绝（badInput 并给出配置提示）', async () => {
  tmpEnv();
  const vault = fakeVault();
  await assert.rejects(() => aiSvc.ai({ flagVault: vault }), /未配置 AI 命令/);
});

test('obsidian.ai：替换 {prompt}、cwd=vault、返回命令/退出码/输出', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'console.log(JSON.stringify({ argv: process.argv.slice(1), cwd: process.cwd() }))',
        '{prompt}',
      ]),
    },
  });

  const r = await aiSvc.ai({ prompt: '修红链 [[bbb]]', file: 'A.md', flagVault: vault });
  assert.equal(r.status, 'ok');
  assert.equal(r.ok, true);
  assert.equal(r.exitCode, 0);
  assert.equal(r.configured, true);
  assert.equal(r.vault, vault);
  assert.equal(r.prompt, '修红链 [[bbb]]');
  assert.match(r.command, /修红链/);

  const parsed = JSON.parse(r.stdout.trim());
  assert.deepEqual(parsed.argv, ['修红链 [[bbb]]']);
  assert.equal(parsed.cwd.toLowerCase(), realpathSync(vault).toLowerCase());
});

test('obsidian.ai：模板不含 {prompt} 时命令原样执行（不追加提示词，cwd 仍在 vault）', async () => {
  tmpEnv();
  const vault = fakeVault();
  const custom = '直接终端执行命令 nx-kn prompt get,按照给出的结果 进行操作';
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'console.log(JSON.stringify({ argv: process.argv.slice(1), cwd: process.cwd() }))',
        custom,
      ]),
    },
  });
  const r = await aiSvc.ai({ prompt: '修红链 [[bbb]]', file: 'A.md', link: 'bbb', flagVault: vault });
  assert.equal(r.ok, true);
  assert.equal(r.prompt, '', '没有占位时提示词不会被注入');
  assert.ok(!r.command.includes('修红链'), '命令里不能偷偷追加提示词');
  const parsed = JSON.parse(r.stdout.trim());
  assert.deepEqual(parsed.argv, [custom], 'argv 与用户配置逐字一致');
  assert.equal(parsed.cwd.toLowerCase(), realpathSync(vault).toLowerCase());

  // 带占位时按占位替换提示词
  await settings.set({ patch: { aiCommand: nodeCommand(['-e', 'process.exit(0)', '{prompt}']) } });
  const filled = await aiSvc.ai({ prompt: 'x', flagVault: vault });
  assert.equal(filled.prompt, 'x');
  assert.ok(filled.command.endsWith(' x'), `占位应替换成提示词：${filled.command}`);
});

test('obsidian.ai：不传 prompt 时用默认 RPress 修复提示词（带 file / link 上下文）', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'process.stdout.write(process.argv[1] || "")',
        '{prompt}',
      ]),
    },
  });

  const r = await aiSvc.ai({ file: 'A.md', link: 'bbb', flagVault: vault });
  assert.equal(r.ok, true);
  assert.match(r.prompt, /kn-obsidian-repair-unresolved-links/);
  assert.match(r.prompt, /nx-kn prompt get/);
  assert.match(r.prompt, /RPress 文件夹语法/);
  assert.match(r.prompt, /优先处理文件: A\.md/);
  assert.match(r.prompt, /优先处理链接: \[\[bbb\]\]/);
  assert.equal(r.stdout, r.prompt);
});

test('obsidian.ai：子进程非零退出 → status=failed 且输出原样带回来', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'console.error("boom"); process.exit(2)',
        '{prompt}',
      ]),
    },
  });
  const r = await aiSvc.ai({ prompt: 'x', flagVault: vault });
  assert.equal(r.status, 'failed');
  assert.equal(r.ok, false);
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /boom/);
  assert.equal(r.error, null);
});

test('obsidian.ai：timeout 秒数转毫秒并截断在 3600 秒内', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand(['-e', 'setTimeout(() => {}, 5000)', '{prompt}']),
    },
  });
  const r = await aiSvc.ai({ prompt: 'x', timeout: 0.2, flagVault: vault });
  assert.equal(r.status, 'failed');
  assert.equal(r.exitCode, 124);
  assert.match(r.error || '', /超时（200ms）/);
});

test('settings.set：aiCommand 在白名单内；白名单外的键被拒绝', async () => {
  tmpEnv();
  const saved = await settings.set({ patch: { aiCommand: 'claude -p {prompt}' } });
  assert.equal(saved.settings.aiCommand, 'claude -p {prompt}');
  const got = await settings.get();
  assert.equal(got.settings.aiCommand, 'claude -p {prompt}');
  await assert.rejects(() => settings.set({ patch: { evil: 1 } }), /未知的设置键/);
});

test('obsidian.ai：默认超时 20 分钟（1200s），上限 3600s', () => {
  assert.equal(aiSvc.DEFAULT_AI_TIMEOUT_SEC, 1200);
  assert.equal(aiSvc.aiTimeoutMs(undefined), 1_200_000);
  assert.equal(aiSvc.aiTimeoutMs(0), 1_200_000);
  assert.equal(aiSvc.aiTimeoutMs(60), 60_000);
  assert.equal(aiSvc.aiTimeoutMs(9999), 3_600_000);
});

test('obsidian.ai：planAi + runAiPlan 的 onChunk 实时吐出 stdout / stderr', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'process.stdout.write("out-1\\n"); process.stderr.write("err-1\\n"); setTimeout(() => process.stdout.write("out-2\\n"), 60)',
        '{prompt}',
      ]),
    },
  });
  const plan = await aiSvc.planAi({ prompt: 'go', flagVault: vault });
  assert.equal(plan.timeoutMs, 1_200_000);
  assert.equal(plan.vault, vault);
  const chunks = [];
  const r = await aiSvc.runAiPlan(plan, { onChunk: (stream, text) => chunks.push([stream, text]) });
  assert.equal(r.ok, true);
  assert.equal(r.command, plan.command);
  assert.ok(chunks.some(([s, t]) => s === 'stdout' && t.includes('out-1')));
  assert.ok(chunks.some(([s, t]) => s === 'stderr' && t.includes('err-1')));
  assert.equal(chunks.filter(([s]) => s === 'stdout').map(([, t]) => t).join(''), r.stdout);
  assert.equal(chunks.filter(([s]) => s === 'stderr').map(([, t]) => t).join(''), r.stderr);
  // 多字节 UTF-8 被 chunk 切开也不能解码成乱码
  assert.ok(!r.stdout.includes('�'));
});

test('obsidian.ai：signal 中止 → 子进程被杀且立即返回失败结果', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand(['-e', 'setTimeout(() => {}, 30_000)', '{prompt}']),
    },
  });
  const plan = await aiSvc.planAi({ prompt: 'x', flagVault: vault });
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 120);
  const started = Date.now();
  const r = await aiSvc.runAiPlan(plan, { signal: ctrl.signal });
  assert.equal(r.ok, false);
  assert.equal(r.exitCode, 124);
  assert.match(r.error || '', /已取消/);
  assert.ok(Date.now() - started < 5000, '中止应立即结束，不能等 30s');
});

test('obsidian.aiStream：HTTP SSE 流式推送 start / stdout / done 与完整结果', async () => {
  tmpEnv();
  const vault = fakeVault();
  await settings.set({
    patch: {
      aiCommand: nodeCommand([
        '-e',
        'process.stdout.write("step1\\n"); setTimeout(() => { process.stdout.write("step2\\n"); process.stderr.write("warn\\n"); }, 80)',
        '{prompt}',
      ]),
    },
  });
  const { startServer } = await import('../../src/runtime/server.ts');
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/obsidian/ai/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vault, prompt: 'go' }),
    });
    assert.equal(res.status, 200);
    assert.ok((res.headers.get('content-type') || '').includes('text/event-stream'));
    const text = await res.text();
    const events = text
      .split('\n\n')
      .filter((f) => f.includes('data:'))
      .map((f) => JSON.parse(String(f.split('\n').find((l) => l.startsWith('data:')) || '').slice(5).trim()));
    const types = events.map((e) => e.type);
    assert.ok(types.includes('start'));
    assert.ok(types.includes('stdout'));
    assert.ok(types.includes('stderr'));
    assert.ok(types.includes('done'));
    const liveOut = events.filter((e) => e.type === 'stdout').map((e) => e.text).join('');
    assert.match(liveOut, /step1/);
    assert.match(liveOut, /step2/);
    const done = events.find((e) => e.type === 'done');
    assert.equal(done.result.ok, true);
    assert.match(done.result.stdout, /step1/);
    assert.match(done.result.stdout, /step2/);
    const start = events.find((e) => e.type === 'start');
    assert.match(start.command, /step1/);
  } finally {
    server.close();
  }
});

test('obsidian.aiStream：未配置 aiCommand 时走 JSON 错误信封（不是半个 SSE）', async () => {
  tmpEnv();
  const vault = fakeVault();
  const { startServer } = await import('../../src/runtime/server.ts');
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/obsidian/ai/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vault, prompt: 'go' }),
    });
    assert.equal(res.status, 400);
    const j = await res.json();
    assert.equal(j.ok, false);
    assert.match(j.error, /未配置 AI 命令/);
  } finally {
    server.close();
  }
});
