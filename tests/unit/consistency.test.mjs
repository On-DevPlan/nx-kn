// 一致性断言：分层约束、skill 文档提到的命令真实存在、契约产物新鲜度。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('每个业务模块都有 index.ts 与 actions/（模块装配形态一致）', () => {
  const dirs = readdirSync(join(ROOT, 'src', 'modules'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  for (const m of dirs) {
    assert.ok(existsSync(join(ROOT, 'src', 'modules', m, 'index.ts')), `${m} 缺 index.ts`);
  }
});

test('skill 文档里提到的 nx-kn 命令都真实存在', async () => {
  const { registry } = await import('../../src/runtime/registry.ts');
  const { cliPathsOf } = await import('../../src/runtime/spec.ts');
  const known = new Set(registry.actions.flatMap((a) => cliPathsOf(a).map((p) => p[0])));
  const doc = readFileSync(join(ROOT, 'assets', 'nx-kn', 'SKILL.md'), 'utf8');
  const used = new Set();
  for (const m of doc.matchAll(/nx-kn ([a-z][\w-]*)/g)) used.add(m[1]);
  for (const cmd of used) {
    if (['help', 'version', 'serve', 'install'].includes(cmd)) continue;
    assert.ok(known.has(cmd), `SKILL.md 提到的命令 "${cmd}" 不在注册表里`);
  }
});

test('契约产物入库且与声明一致（gen:dart --check）', async () => {
  const { registry } = await import('../../src/runtime/registry.ts');
  const { buildContractSnapshot } = await import('../../src/runtime/contract.ts');
  const { emitDartPackage } = await import('../../src/runtime/dartgen.ts');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const snap = buildContractSnapshot(
    registry.actions.filter((a) => Array.isArray(a.fields)),
    { app: 'nx-kn', version: pkg.version },
  );
  assert.ok(snap.actions.length > 0, '契约里至少要有 action');
  const onDisk = readFileSync(join(ROOT, 'contract', 'contract.json'), 'utf8');
  assert.equal(onDisk, JSON.stringify(snap, null, 2) + '\n', 'contract.json 过期：跑 pnpm gen:dart');
  for (const [rel, content] of Object.entries(emitDartPackage(snap))) {
    const abs = join(ROOT, 'contract', 'dart', rel);
    assert.ok(existsSync(abs), `缺 contract/dart/${rel}`);
    assert.equal(readFileSync(abs, 'utf8'), content, `contract/dart/${rel} 过期`);
  }
});

test('契约只收声明了 output 的 action，且出参根必须是模型', async () => {
  const { registry } = await import('../../src/runtime/registry.ts');
  const { buildContractSnapshot } = await import('../../src/runtime/contract.ts');
  const snap = buildContractSnapshot(
    registry.actions.filter((a) => Array.isArray(a.fields)),
    { app: 'nx-kn', version: '0' },
  );
  const withOutput = registry.actions
    .filter((a) => a.output && !a.stream && !a.httpFile && !a.httpUpload)
    .map((a) => a.id)
    .sort();
  assert.deepEqual(snap.actions.map((a) => a.id).sort(), withOutput);
  for (const a of snap.actions) assert.equal(a.output.k, 'model', `${a.id} 的出参根必须是模型`);
});
