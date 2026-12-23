// smoke 测试：在真实进程里跑通关键路径（CLI 契约 + HTTP 端点 + zg 可选回退）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'kn.mjs');

function run(cmdline, env = {}, cwd = tmpdir()) {
  return exec(process.execPath, [BIN, ...cmdline.split(' ').filter(Boolean)], {
    cwd,
    env: { ...process.env, ...env },
  });
}

function isolatedEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-smoke-'));
  return { env: { NX_KN_STORE: join(dir, 'store.json') }, dir };
}

test('version 输出裸版本号（可被 V=$(nx-kn version) 消费）', async () => {
  const { stdout } = await run('version');
  assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('prompt get：基于知识库根现算的紧凑上下文（红链/目标/frontmatter/校验命令）+ 精简提示词', async () => {
  const { env, dir } = isolatedEnv();
  const vault = join(dir, 'vault');
  mkdirSync(join(vault, '.obsidian'), { recursive: true });
  writeFileSync(join(vault, 'A.md'), '# A\n\n[[bbb]]\n', 'utf8');
  const outEnv = { ...env, NX_OBSIDIAN_VAULT: vault };
  const shellVault = vault.replace(/\\/g, '/');

  const { stdout } = await run('prompt get', outEnv);
  assert.match(stdout, /^# nx-kn prompt get\n/);
  assert.ok(stdout.includes(`知识库根（工作目录）：\`${vault}\``));
  assert.ok(stdout.includes(`cd "${shellVault}"`));
  assert.ok(stdout.includes('[[bbb]]'));
  assert.ok(stdout.includes('A/bbb.md'));
  assert.ok(stdout.includes(`Read \`${join(vault, 'A.md')}\` 第 3 行`));
  assert.ok(stdout.includes(`Write \`${join(vault, 'A', 'bbb.md')}\``));
  assert.match(stdout, /bklink:\n\s+- "\[\[A\]\]"/);
  assert.ok(stdout.includes(`cd "${shellVault}" && nx-kn obsidian check --snapshot nxkn-snapshot.json`));
  assert.ok(stdout.includes(`cd "${shellVault}" && nx-kn obsidian check --snapshot-before nxkn-snapshot.json --new-file "A/bbb.md"`));
  assert.ok(stdout.includes(`cd "${shellVault}" && nx-kn obsidian scan --json`));
  assert.match(stdout, /## 流程与要求/);
  assert.match(stdout, /RPress 文件夹语法/);
  assert.match(stdout, /把红链当作读者的真问题/);
  assert.match(stdout, /不要反问用户/);
  assert.match(stdout, /底层原理/);
  assert.ok(stdout.length <= 2000, `prompt get 应精简到 ≤2000 字，实际 ${stdout.length}`);
  assert.ok(!stdout.includes('项目解读模式详解'));
  assert.ok(!stdout.includes('问卷模式'));
  assert.doesNotMatch(stdout, /^\{/);

  const r = JSON.parse((await run('prompt get --json', outEnv)).stdout);
  assert.equal(r.status, 'ok');
  assert.equal(r.skill, 'kn-obsidian-repair-unresolved-links');
  assert.equal(r.vault, vault);
  assert.equal(r.cwd, vault);
  assert.equal(r.unresolved.count, 1);
  assert.equal(r.unresolved.targets[0].target, 'A/bbb.md');
  assert.ok(r.docs.some((d) => d.ref === 'PROMPT.md' && d.kind === 'sop'));
  assert.equal(r.chars, r.prompt.length);
  assert.ok(r.chars <= 2000, `prompt get --json 的 prompt 应 ≤2000 字，实际 ${r.chars}`);

  // 没配置 vault 的现场也要能拿到精简提示词（不抛错）
  const bare = JSON.parse((await run('prompt get --json', env, mkdtempSync(join(tmpdir(), 'nx-kn-bare-')))).stdout);
  assert.equal(bare.status, 'ok');
  assert.equal(bare.vault, null);
  assert.match(bare.context, /未配置/);
  assert.match(bare.prompt, /## 流程与要求/);
});

test('routes: 命令表含各域命令且带 HTTP 对照', async () => {
  const { stdout } = await run('routes --json');
  const r = JSON.parse(stdout);
  assert.ok(r.count >= 30, `至少 30 条命令，实际 ${r.count}`);
  const ids = r.routes.map((x) => x.id);
  for (const id of [
    'home.bootstrap',
    'settings.get',
    'settings.set',
    'obsidian.get',
    'obsidian.set',
    'obsidian.spec',
    'kb.status',
    'kb.query',
    'system.contract',
  ]) {
    assert.ok(ids.includes(id), `缺命令 ${id}`);
  }
});

test('health：命令表可生成、存储路径可达', async () => {
  const { env } = isolatedEnv();
  const r = JSON.parse((await run('health --json', env)).stdout);
  assert.equal(r.status, 'ok');
  assert.ok(r.commands >= 30);
});

test('settings set → get：写读闭环走真实存储', async () => {
  const { env } = isolatedEnv();
  await run('settings set theme=dark lang=zh', env);
  const r = JSON.parse((await run('settings get --json', env)).stdout);
  assert.equal(r.settings.theme, 'dark');
  assert.equal(r.settings.lang, 'zh');
});

test('settings set 白名单外的键被拒绝', async () => {
  const { env } = isolatedEnv();
  await assert.rejects(
    () => run('settings set hacker=yes', env),
    (err) => {
      assert.match(err.stderr, /未知的设置键/);
      return true;
    },
  );
});

test('help 三级渐进披露 + --json 命令表', async () => {
  const { stdout } = await run('help --json');
  const entries = JSON.parse(stdout);
  assert.ok(Array.isArray(entries));
  assert.ok(entries.some((e) => e.id === 'kb.query'));
  assert.match((await run('help kb')).stdout, /知识库/);
  assert.match((await run('kb query --help')).stdout, /nx-kn query/);
});

test('未知命令 exit 1', async () => {
  await assert.rejects(() => run('nope'));
});

test('contract：契约端点带指纹与 action 清单', async () => {
  const r = JSON.parse((await run('contract --json')).stdout);
  assert.match(r.hash, /^[0-9a-f]{16}$/);
  assert.ok(r.actions.some((a) => a.id === 'kb.query'));
  assert.ok(r.actions.every((a) => a.http), '契约只收带 HTTP 的 action');
});

test('kb status：一个库都没有时给出引导而不是报错', async () => {
  const { env } = isolatedEnv();
  const r = JSON.parse((await run('status --json', { ...env, NX_KN_VAULT: '' })).stdout);
  assert.equal(r.status, 'ok');
  assert.equal(r.configured, false);
  assert.deepEqual(r.vaults, []);
  assert.equal(typeof r.zg.installed, 'boolean');
  assert.match(r.hint, /kb add/);
});

test('kb add → list → query（zg 关闭时回退内置关键词）', async () => {
  const { env, dir } = isolatedEnv();
  const vault = join(dir, 'vault');
  mkdirSync(join(vault, 'notes'), { recursive: true });
  writeFileSync(join(vault, 'notes', 'a.md'), '# 登录超时\n\n登录页提示超时，排查记录。\n', 'utf8');
  const withVault = { ...env, NX_KN_ZG: 'off' };

  const added = JSON.parse((await run('kb add ' + vault + ' --json', withVault)).stdout);
  assert.equal(added.added, true);

  const list = JSON.parse((await run('kb list --json', withVault)).stdout);
  assert.equal(list.count, 1);
  assert.equal(list.vaults[0].path, vault);

  const q = JSON.parse((await run('query 登录超时 --json', withVault)).stdout);
  assert.equal(q.engine, 'fallback');
  assert.ok(q.hits.length >= 1, '内置关键词应命中');
  assert.equal(q.hits[0].path, 'notes/a.md');
});

test('kb index：zg 不可用时明确报错（不是静默跳过）', async () => {
  const { env, dir } = isolatedEnv();
  const vault = join(dir, 'vault2');
  mkdirSync(vault, { recursive: true });
  writeFileSync(join(vault, 'a.md'), '# a\n\n内容\n', 'utf8');
  const withVault = { ...env, NX_KN_ZG: 'off' };
  await run('kb add ' + vault, withVault);
  await assert.rejects(
    () => run('index --json', withVault),
    (err) => {
      assert.match(err.stdout, /zg 不可用/);
      return true;
    },
  );
});

test('skill list：含主 skill 与默认 group', async () => {
  const r = JSON.parse((await run('skill list --json')).stdout);
  assert.ok(r.skills.includes('nx-kn'), '缺主 skill');
  assert.equal(r.defaultGroup, 'nx-kn');
});

test('skill install：项目根安装注入路径，非项目目录拒绝', async () => {
  const to = mkdtempSync(join(tmpdir(), 'nx-kn-skill-'));
  const ok = JSON.parse((await run(`skill install nx-kn --to ${to} --json`, {}, ROOT)).stdout);
  assert.equal(ok.status, 'ok');

  const skill = readFileSync(join(to, 'nx-kn', 'SKILL.md'), 'utf8');
  assert.ok(skill.includes(ROOT.replace(/\\/g, '/')), '应注入项目根路径');
  assert.ok(!skill.includes('{{PROJECT_ROOT}}'), '不应残留安装期占位');
  assert.ok(!existsSync(join(to, 'nx-kn', 'hooks.json')), 'hooks.json 不复制');
  assert.ok(!existsSync(join(to, 'nx-kn', 'install')), 'install/ 不复制');

  const wrong = mkdtempSync(join(tmpdir(), 'nx-kn-wrong-'));
  await assert.rejects(
    () => run(`skill install nx-kn --to ${wrong} --json`, {}, wrong),
    (err) => {
      const payload = JSON.parse(err.stdout);
      assert.match(payload.error, /项目根目录内安装/);
      return true;
    },
  );
});

test('skill install --all：一次装全部 skill；与 name/--group 互斥', async () => {
  const to = mkdtempSync(join(tmpdir(), 'nx-kn-all-'));
  const r = JSON.parse((await run(`skill install --all --to ${to} --json`, {}, ROOT)).stdout);
  assert.equal(r.status, 'ok');
  assert.ok(r.skills.length >= 1);
  assert.ok(r.skills.some((x) => x.skill === 'nx-kn'));
  assert.ok(existsSync(join(to, 'nx-kn', 'SKILL.md')));

  const again = JSON.parse((await run(`skill install --all --to ${to} --json`, {}, ROOT)).stdout);
  assert.ok(again.skills.every((x) => x.skipped));

  await assert.rejects(
    () => run(`skill install nx-kn --all --to ${to} --json`, {}, ROOT),
    (err) => {
      assert.match(JSON.parse(err.stdout).error, /--all/);
      return true;
    },
  );
});

test('obsidian：未配置时返回业务结果（configured:false）而不是报错', async () => {
  const { env } = isolatedEnv();
  const r = JSON.parse((await run('obsidian get --json', { ...env, NX_OBSIDIAN_VAULT: '' })).stdout);
  assert.equal(r.status, 'ok');
  assert.equal(r.configured, false);
  assert.ok(Array.isArray(r.hints));
});
