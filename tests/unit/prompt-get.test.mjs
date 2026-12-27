// 内嵌 prompt（nx-kn prompt get）：
//   · 完整 skill 包（SKILL.md + references/** + scripts/**）仍可一次拼成自包含提示词（skill install 用）
//   · prompt get 走精简提示词 PROMPT.md：流程与要求压到 ≤2000 字，只留「把红链当问题回答」的规范
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache } from '../../src/core/store.ts';
import {
  buildCompactPrompt,
  buildEmbeddedPrompt,
  EMBEDDED_PROMPT_SKILL,
} from '../../src/core/skills/prompt.ts';
import { buildRepairPrompt } from '../../src/modules/obsidian/prompt.ts';
import * as obsidianBase from '../../src/modules/obsidian/base.ts';

test('prompt get：SKILL.md 原文 + references 内嵌，自包含 SOP', async () => {
  const r = await buildEmbeddedPrompt();
  assert.equal(r.status, 'ok');
  assert.equal(r.skill, EMBEDDED_PROMPT_SKILL);
  assert.equal(r.chars, r.prompt.length);
  assert.deepEqual(
    r.docs.map((d) => [d.ref, d.kind]),
    [
      ['SKILL.md', 'sop'],
      ['references/10-project-mode.md', 'reference'],
    ],
  );

  // SOP 原文（开头的 frontmatter 与标题保留）
  assert.ok(r.prompt.startsWith('---\nname: kn-obsidian-repair-unresolved-links\n'));
  assert.match(r.prompt, /# Obsidian 未解析双链补全/);
  // 核心约束与 RPress 嵌套目录规则必须在提示词里
  assert.match(r.prompt, /所有未解析双链都要创建笔记/);
  assert.match(r.prompt, /RPress 文件夹语法/);
  assert.match(r.prompt, /A\.md/);
  assert.match(r.prompt, /A\/bbb\.md/);
  assert.ok(!r.prompt.includes('nx-kn obsidian repair'), '不再提供脚本修复命令');
  assert.match(r.prompt, /nx-kn obsidian check/);
  // 参考文档内容一并内嵌
  assert.match(r.prompt, /项目解读模式详解/);
  assert.match(r.prompt, /nx-kn 随包内嵌：references\/10-project-mode\.md/);
  // 原样输出：没有 skill get 的安装状态包装
  assert.ok(!r.prompt.includes('-- install 状态 --'));
});

test('buildCompactPrompt：精简提示词 ≤2000 字，只讲流程与要求（无问卷/项目模式/反问）', async () => {
  const r = await buildCompactPrompt();
  assert.equal(r.status, 'ok');
  assert.equal(r.skill, EMBEDDED_PROMPT_SKILL);
  assert.equal(r.chars, r.prompt.length);
  assert.deepEqual(
    r.docs.map((d) => [d.ref, d.kind]),
    [['PROMPT.md', 'sop']],
  );
  assert.ok(r.chars <= 2000, `精简提示词应 ≤2000 字，实际 ${r.chars}`);
  // 用户要求的内容规则：把红链当问题、准确丰富、讲底层原理、不反问
  assert.match(r.prompt, /把红链当作读者的真问题/);
  assert.match(r.prompt, /准确、丰富/);
  assert.match(r.prompt, /底层原理/);
  assert.match(r.prompt, /不要反问用户/);
  // 流程规则仍在
  assert.match(r.prompt, /RPress 文件夹语法/);
  assert.match(r.prompt, /frontmatter/);
  assert.match(r.prompt, /passed=true/);
  assert.match(r.prompt, /check --new-file/);
  assert.match(r.prompt, /收敛结论/);
  // 已删除的长文内容约束与重复描述不应回潮
  for (const banned of ['问卷模式', '模式 A', '项目解读模式', '停下来问用户', '步骤 0.2', '并发模式']) {
    assert.ok(!r.prompt.includes(banned), `精简提示词不应包含：${banned}`);
  }
  // 完整 SKILL.md 仍保留（skill install 用），不进入 prompt get
  const full = await buildEmbeddedPrompt();
  assert.ok(full.chars > r.chars * 5, '完整 SKILL.md 仍应保留，供 skill install 使用');
});

test('buildCompactPrompt：缺少 PROMPT.md 时报错，不返回空提示词', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-compact-'));
  writeFileSync(join(dir, 'SKILL.md'), '# SOP\n');
  await assert.rejects(
    () => buildCompactPrompt('demo', { dir }),
    /内嵌 prompt 找不到精简提示词资产/,
  );
});

test('prompt get：references/** 与 scripts/** 里的文本都内嵌（脚本包成代码块，二进制跳过）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-'));
  mkdirSync(join(dir, 'references'));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, 'SKILL.md'), '# SOP\n\n正文\n');
  writeFileSync(join(dir, 'references', '10-a.md'), '# 参考 A\n');
  writeFileSync(join(dir, 'scripts', 'scan.py'), 'print("hi")\n');
  writeFileSync(join(dir, 'scripts', 'ignore.bin'), Buffer.from([0, 1, 2]));

  const r = await buildEmbeddedPrompt('demo', { dir });
  assert.deepEqual(
    r.docs.map((d) => [d.ref, d.kind]),
    [
      ['SKILL.md', 'sop'],
      ['references/10-a.md', 'reference'],
      ['scripts/scan.py', 'script'],
    ],
  );
  assert.ok(r.prompt.startsWith('# SOP\n\n正文'));
  assert.match(r.prompt, /<!-- nx-kn 随包内嵌：references\/10-a\.md -->\n\n# 参考 A/);
  assert.match(r.prompt, /```py\nprint\("hi"\)\n```/);
  assert.ok(!r.prompt.includes('ignore.bin'));
});

test('prompt get：skill 资产缺失时报错，不返回空提示词', async () => {
  await assert.rejects(
    () => buildEmbeddedPrompt('no-such-skill'),
    /内嵌 prompt 找不到 skill 资产/,
  );
});

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-store-'));
  process.env.NX_KN_STORE = join(dir, 'store.json');
  delete process.env.NX_OBSIDIAN_VAULT;
  delete process.env.NX_KN_VAULT;
  clearCache();
  return dir;
}

test('buildRepairPrompt：精简上下文（红链/目标/frontmatter/校验命令）+ 精简提示词 ≤2000 字', async () => {
  tmpStore();
  const vault = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-vault-'));
  mkdirSync(join(vault, '.obsidian'));
  mkdirSync(join(vault, 'nx-kn'));
  writeFileSync(join(vault, 'A.md'), '# A\n\n[[bbb]]\n', 'utf8');
  writeFileSync(join(vault, 'nx-kn', 'base-content.md'), '# 内容规范\n', 'utf8');
  await obsidianBase.set({
    patch: {
      vault,
      'docs.content': 'nx-kn/base-content.md',
    },
  });

  const r = await buildRepairPrompt();
  assert.equal(r.status, 'ok');
  assert.equal(r.skill, EMBEDDED_PROMPT_SKILL);
  assert.equal(r.vault, vault);
  assert.equal(r.vaultSource, 'store');
  assert.equal(r.cwd, vault);
  assert.equal(r.chars, r.prompt.length);
  const contentSpec = r.specs.find((d) => d.key === 'content');
  assert.ok(contentSpec, 'content 规范要出现在 specs 里');
  assert.equal(contentSpec.rel, 'nx-kn/base-content.md');
  assert.equal(contentSpec.exists, true);
  assert.equal(contentSpec.path, join(vault, 'nx-kn', 'base-content.md'));

  // 红链 + RPress 嵌套目标 + 已生成的 frontmatter
  assert.equal(r.unresolved.count, 1);
  assert.equal(r.unresolved.targets.length, 1);
  const t = r.unresolved.targets[0];
  assert.equal(t.link, 'bbb');
  assert.equal(t.source, 'A.md');
  assert.equal(t.line, 3);
  assert.equal(t.target, 'A/bbb.md');
  assert.equal(t.targetAbs, join(vault, 'A', 'bbb.md'));
  assert.equal(t.exists, false);
  assert.equal(t.lineText, '[[bbb]]');
  assert.match(t.frontmatter, /^---\ncreatime: /);
  assert.match(t.frontmatter, /\ntags: \[\]\n/);
  assert.match(t.frontmatter, /\nbklink:\n  - "\[\[A\]\]"\n/);

  // 上下文：工作目录 / 直接 Read 出处 / 直接 Write 目标 / 存在的规范给绝对路径 / 自带 cd 的校验命令
  const shellVault = vault.replace(/\\/g, '/');
  assert.match(r.context, /知识库根（工作目录）/);
  assert.ok(r.context.includes(`cd "${shellVault}"`));
  assert.ok(r.context.includes(`Read \`${join(vault, 'A.md')}\` 第 3 行`));
  assert.ok(r.context.includes(`Write \`${join(vault, 'A', 'bbb.md')}\``));
  assert.ok(r.context.includes('相对 `A/bbb.md`'));
  assert.ok(r.context.includes('bklink:'));
  assert.ok(r.context.includes(`\`${join(vault, 'nx-kn', 'base-content.md')}\``));
  assert.ok(r.context.includes(`cd "${shellVault}" && nx-kn obsidian check --new-file "A/bbb.md" --link "bbb"`));
  assert.ok(r.context.includes('passed=true 才算完成'));
  assert.ok(!r.context.includes('nxkn-snapshot.json'), '写后验收收敛成一条免快照命令');

  // 完整 prompt = 精简上下文 + 精简提示词；整段 ≤2000 字
  assert.ok(r.prompt.startsWith('# nx-kn prompt get'));
  assert.ok(r.prompt.startsWith(r.context));
  assert.ok(r.prompt.includes('## 流程与要求'));
  assert.match(r.prompt, /把红链当作读者的真问题/);
  assert.match(r.prompt, /不要反问用户/);
  assert.match(r.prompt, /底层原理/);
  assert.match(r.prompt, /收敛结论/);
  assert.match(r.prompt, /先给明确结论/);
  assert.ok(r.chars <= 2000, `prompt get 单红链样本应 ≤2000 字，实际 ${r.chars}`);
  assert.ok(!r.prompt.includes('项目解读模式详解'));
  assert.ok(!r.prompt.includes('问卷模式'));
  assert.deepEqual(
    r.docs.map((d) => [d.ref, d.kind]),
    [['PROMPT.md', 'sop']],
  );
});

test('buildRepairPrompt：无红链给出「无红链」现场；未配置 vault 也返回精简提示词、不要求反问', async () => {
  tmpStore();
  const vault = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-empty-'));
  mkdirSync(join(vault, '.obsidian'));
  writeFileSync(join(vault, 'A.md'), '# A\n\n没有红链\n', 'utf8');
  const empty = await buildRepairPrompt({ flagVault: vault });
  assert.equal(empty.unresolved.count, 0);
  assert.equal(empty.unresolved.targets.length, 0);
  assert.match(empty.context, /当前没有未解析红链/);
  assert.match(empty.context, /不要 Write 文件/);
  assert.match(empty.context, /不要声称 passed=true/);
  assert.ok(empty.context.includes(`cd "${vault.replace(/\\/g, '/')}" && nx-kn obsidian scan --json`));
  // 规范全部缺失时不列可选参考、不提示去问用户
  assert.ok(!empty.context.includes('可选参考'));
  assert.ok(!empty.context.includes('步骤 0.2'));
  assert.ok(!empty.context.includes('问用户'));

  // 无任何 vault 配置：不抛错，返回精简提示词 + 配置提示
  tmpStore();
  const bare = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-bare-'));
  const prev = process.cwd();
  process.chdir(bare);
  try {
    const r = await buildRepairPrompt();
    assert.equal(r.vault, null);
    assert.equal(r.cwd, null);
    assert.equal(r.unresolved.count, 0);
    assert.match(r.context, /未配置/);
    assert.match(r.prompt, /## 流程与要求/);
    assert.ok(r.chars <= 2000, `无 vault 时也应 ≤2000 字，实际 ${r.chars}`);
  } finally {
    process.chdir(prev);
  }
});
