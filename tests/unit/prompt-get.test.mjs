// 内嵌 prompt（nx-kn prompt get）：skill 包原文（SKILL.md + references/** + scripts/**）
// 必须能一次拼成自包含的提示词，并如实处理缺失资产。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache } from '../../src/core/store.ts';
import {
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
  assert.match(r.prompt, /nx-kn obsidian repair/);
  assert.match(r.prompt, /nx-kn obsidian check/);
  // 参考文档内容一并内嵌
  assert.match(r.prompt, /项目解读模式详解/);
  assert.match(r.prompt, /nx-kn 随包内嵌：references\/10-project-mode\.md/);
  // 原样输出：没有 skill get 的安装状态包装
  assert.ok(!r.prompt.includes('-- install 状态 --'));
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

test('buildRepairPrompt：基于知识库根现扫红链，嵌入目标/frontmatter/Read 路径/带 cd 脚本', async () => {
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
  assert.ok(contentSpec, 'content 规范要出现在上下文里');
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

  // 上下文：工作目录 / 直接 Read / 规范绝对路径 / frontmatter / 自带 cd 的命令
  const shellVault = vault.replace(/\\/g, '/');
  assert.match(r.context, /知识库根（工作目录）/);
  assert.ok(r.context.includes(`cd "${shellVault}"`));
  assert.ok(r.context.includes(`直接 Read \`${join(vault, 'A.md')}\``));
  assert.match(r.context, /该行：`\[\[bbb\]\]`/);
  assert.ok(r.context.includes(`A/bbb.md`));
  assert.ok(r.context.includes('bklink:'));
  assert.match(r.context, /【存在】直接 Read/);
  assert.ok(r.context.includes(`cd "${shellVault}" && nx-kn obsidian spec`));
  assert.ok(r.context.includes(`cd "${shellVault}" && nx-kn obsidian repair --dry-run`));
  assert.ok(
    r.context.includes(
      `cd "${shellVault}" && nx-kn obsidian check --snapshot-before nxkn-snapshot.json --new-file "A/bbb.md"`,
    ),
  );
  // 完整 prompt = 上下文 + 原始 SOP + references 原文
  assert.ok(r.prompt.startsWith('# nx-kn prompt get · 运行时上下文'));
  assert.ok(r.prompt.includes(r.context));
  assert.ok(r.prompt.includes('---\nname: kn-obsidian-repair-unresolved-links'));
  assert.match(r.prompt, /RPress 文件夹语法/);
  assert.match(r.prompt, /项目解读模式详解/);
  assert.ok(r.docs.some((d) => d.ref === 'SKILL.md'));
});

test('buildRepairPrompt：没有未解析红链时给出「无红链」现场；未配置 vault 也返回完整 SOP', async () => {
  tmpStore();
  const vault = mkdtempSync(join(tmpdir(), 'nx-kn-prompt-empty-'));
  mkdirSync(join(vault, '.obsidian'));
  writeFileSync(join(vault, 'A.md'), '# A\n\n没有红链\n', 'utf8');
  const empty = await buildRepairPrompt({ flagVault: vault });
  assert.equal(empty.unresolved.count, 0);
  assert.equal(empty.unresolved.targets.length, 0);
  assert.match(empty.context, /目前没有未解析红链/);
  assert.ok(empty.context.includes(`cd "${vault.replace(/\\/g, '/')}" && nx-kn obsidian repair --dry-run`));

  // 无任何 vault 配置：不抛错，返回 SOP + 配置提示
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
    assert.match(r.prompt, /# Obsidian 未解析双链补全/);
  } finally {
    process.chdir(prev);
  }
});
