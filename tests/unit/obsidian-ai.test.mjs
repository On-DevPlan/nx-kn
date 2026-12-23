// AI 触发链路：命令分词 / 提示词占位 / 子进程执行 / obsidian.ai 服务。
//
// 这组测试钉的是「按钮运行 AI 命令」在服务端的全部约定：
// - 配置串支持普通命令行（引号感知）与 JSON 数组两种写法，执行走 argv + shell:false；
// - {prompt} 占位被替换，没有占位则追加；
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

test('applyPrompt：替换 {prompt}；没有占位就追加到末尾', () => {
  assert.deepEqual(
    applyPrompt(['claude', '-p', '{prompt}'], '修红链'),
    ['claude', '-p', '修红链'],
  );
  assert.deepEqual(applyPrompt(['claude', '-p'], '修红链'), ['claude', '-p', '修红链']);
  // 只替换 token 整体匹配，不碰字符串内部
  assert.deepEqual(applyPrompt(['x{key}'], 'p'), ['x{key}', 'p']);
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
