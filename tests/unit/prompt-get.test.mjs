// 内嵌 prompt（nx-kn prompt get）：skill 包原文（SKILL.md + references/** + scripts/**）
// 必须能一次拼成自包含的提示词，并如实处理缺失资产。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildEmbeddedPrompt,
  EMBEDDED_PROMPT_SKILL,
} from '../../src/core/skills/prompt.ts';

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
