// obsidian 文件系统层：仓库选择 / 目录树 / 正文 CRUD / 附件。
//
// 这组测试钉的是「手机上编辑笔记」赖以成立的契约：
// - 写入带 expectedSha256 时，别人改过就拒绝（乐观锁，不静默覆盖）；
// - 删除默认进 .trash（可在 Obsidian 撤销），--purge 才永久删；
// - 任何相对路径都不能穿出 vault（../ / 绝对路径 / 盘符）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache } from '../../src/core/store.ts';
import * as fs from '../../src/modules/obsidian/fs.ts';

function tmpData() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-ofs-'));
  process.env.NX_KN_STORE = join(dir, 'store.json');
  delete process.env.NX_OBSIDIAN_VAULT;
  clearCache();
  return dir;
}

function fakeVault() {
  const dir = mkdtempSync(join(tmpdir(), 'nx-kn-vault-'));
  mkdirSync(join(dir, '.obsidian'));
  mkdirSync(join(dir, '日常'), { recursive: true });
  writeFileSync(join(dir, '日常', 'a.md'), '# a\n\n[[bbb]]\n', 'utf8');
  return dir;
}

test('vaults：列出来源（store / kb）并标出当前生效的那个', async () => {
  tmpData();
  const vault = fakeVault();
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });
  const kbDir = mkdtempSync(join(tmpdir(), 'nx-kn-kb-'));
  const { mutateStore } = await import('../../src/core/store.ts');
  await mutateStore((s) => {
    s.kb.vaults.push({ path: kbDir, name: 'kb', model: null, addedAt: null });
  });
  const r = await fs.vaults({});
  assert.equal(r.count, 2);
  assert.equal(r.vault, vault);
  assert.ok(r.vaults.find((v) => v.path === vault)?.current);
  assert.equal(r.vaults.find((v) => v.path === kbDir)?.source, 'kb');
});

test('tree：目录在前、分类正确，隐藏与索引目录不出现', async () => {
  tmpData();
  const vault = fakeVault();
  writeFileSync(join(vault, '日常', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  mkdirSync(join(vault, '.trash'));
  mkdirSync(join(vault, '.zvec-grep'));
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });

  const r = await fs.tree({ dir: '日常' });
  assert.deepEqual(r.entries.map((e) => e.name), ['a.md', 'pic.png']);
  assert.equal(r.entries[0].kind, 'note');
  assert.equal(r.entries[1].kind, 'attachment');

  const root = await fs.tree({});
  assert.ok(!root.entries.some((e) => e.name.startsWith('.')), '隐藏目录不出现');
  assert.equal(root.entries[0].kind, 'dir');
});

test('note/write：读写往返 + sha256 乐观锁（别人改过就拒绝）', async () => {
  tmpData();
  const vault = fakeVault();
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });

  const note = await fs.note({ file: '日常/a.md' });
  assert.equal(note.sha256.length, 64);

  const w = await fs.write({ file: '日常/a.md', content: '# a\n\n改过了\n', expectedSha256: note.sha256 });
  assert.equal(w.created, false);
  assert.notEqual(w.sha256, note.sha256);

  await assert.rejects(
    () => fs.write({ file: '日常/a.md', content: 'x', expectedSha256: note.sha256 }),
    /已被其他进程修改/,
  );
});

test('write：新建笔记 created=true；路径必须 .md 且不得穿出 vault', async () => {
  tmpData();
  const vault = fakeVault();
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });

  const r = await fs.write({ file: '日常/新笔记.md', content: '# 新\n' });
  assert.equal(r.created, true);
  assert.ok(existsSync(join(vault, '日常', '新笔记.md')));

  await assert.rejects(() => fs.write({ file: '日常/不是笔记.txt', content: 'x' }), /必须以 \.md 结尾/);
  await assert.rejects(() => fs.write({ file: '../../逃逸.md', content: 'x' }), /不得包含 \.\./);
});

test('mkdir/move/delete：建目录、移动改名、删除默认进 .trash', async () => {
  tmpData();
  const vault = fakeVault();
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });

  const d = await fs.mkdir({ dir: '日常/sub' });
  assert.equal(d.created, true);
  assert.equal((await fs.mkdir({ dir: '日常/sub' })).created, false);

  await fs.write({ file: '日常/sub/x.md', content: '# x\n' });
  const mv = await fs.move({ from: '日常/sub/x.md', to: '日常/sub/y.md' });
  assert.equal(mv.to, '日常/sub/y.md');
  assert.ok(existsSync(join(vault, '日常', 'sub', 'y.md')));

  const del = await fs.remove({ path: '日常/sub/y.md' });
  assert.equal(del.deleted, false);
  assert.ok(del.trashed.includes('.trash/'));
  assert.ok(!existsSync(join(vault, '日常', 'sub', 'y.md')));
  assert.ok(existsSync(del.trashed), '回收站里的备份真实存在');

  const gone = await fs.asset({ file: '日常/sub/y.md' }).then(() => null, (e) => e);
  assert.match(String(gone.message), /不存在/);
});

test('asset：CLI 只给元信息，HTTP 回字节', async () => {
  tmpData();
  const vault = fakeVault();
  writeFileSync(join(vault, '日常', 'p.png'), Buffer.from([1, 2, 3, 4]));
  const { set } = await import('../../src/modules/obsidian/base.ts');
  await set({ patch: { vault } });

  const meta = await fs.asset({ file: '日常/p.png' });
  assert.equal(meta.size, 4);
  assert.equal(meta.mime, 'image/png');
  assert.equal(meta.download, undefined);

  const http = await fs.asset({ file: '日常/p.png', transport: 'http' });
  assert.equal(http.download.contentType, 'image/png');
  assert.equal(Buffer.from(http.download.buffer).length, 4);
});
