// help 的**三级渐进披露**：默认只给下一层的入口。
//
// 守四件事：
//   1. 第一层（概览）不展开任何命令（否则又是一堵墙）；
//   2. 列表层用 brief（签名）而不是 usage —— 后者带字段说明，会把表撑爆；
//   3. 单条层必须有参数/选项表，且字段说明只在这里展开一次；
//   4. `help <命令>` 与 `<命令> --help` 是同一份渲染（两处各写一遍必然漂移）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  commandEntry,
  displayWidth,
  helpEntries,
  renderHelp,
} from '../../src/runtime/help.ts';
import { APP_NAME } from '../../src/core/paths.ts';

const CMDS = [
  {
    id: 'home.health',
    module: 'home',
    cli: ['health'],
    summary: '自检：存储目录是否可写',
    fields: [],
  },
  {
    id: 'home.greet',
    module: 'home',
    cli: ['greet'],
    summary: '打个招呼',
    args: ['name'],
    fields: [
      { name: 'name', kind: 'string', positional: true, required: true, desc: '要问候的名字' },
      { name: 'loud', kind: 'boolean', positional: false, required: false, desc: '大声问候（全大写）' },
    ],
  },
  {
    id: 'platform.events',
    module: 'platform',
    cli: [['events'], ['watch']],
    summary: '变更通知流',
    fields: [],
  },
  {
    id: 'skill.install',
    module: 'skill',
    cli: ['skill', 'install'],
    summary: '安装 skill',
    fields: [
      { name: 'name', kind: 'string', positional: true, required: false, desc: '要安装的 skill 名' },
      { name: 'force', kind: 'boolean', positional: false, required: false, desc: '强制覆盖' },
    ],
  },
];

const TITLES = { home: '首页', skill: 'Skill' };
const ENTRIES = CMDS.map((c) => commandEntry(c, TITLES));

test('brief 只留必填 flag，可选开关收成 [选项]', () => {
  const byId = Object.fromEntries(ENTRIES.map((e) => [e.id, e.brief]));
  assert.equal(byId['home.health'], `${APP_NAME} health`);
  assert.equal(byId['home.greet'], `${APP_NAME} greet <name> [选项]`);
  assert.equal(byId['skill.install'], `${APP_NAME} skill install [name] [选项]`);
});

test('第一层只给模块与入口，不展开命令表', () => {
  const text = renderHelp(ENTRIES, { overview: true });
  assert.match(text, /用法:/);
  assert.match(text, /模块:/);
  assert.match(text, /home\s+首页\s+2 条/);
  assert.match(text, /help --all/);
  // 只有「用法」与「上手」两处会出现命令，其余命令一律留到下一层
  const cmdLines = text.split('\n').filter((l) => l.trimStart().startsWith(APP_NAME + ' '));
  assert.ok(cmdLines.length <= 6, `概览展开了 ${cmdLines.length} 条命令`);
  assert.doesNotMatch(text, new RegExp(APP_NAME + ' skill install'));
});

test('第一层的「条数」列按显示宽度对齐（CJK 算两格）', () => {
  assert.equal(displayWidth('首页'), 4);
  const text = renderHelp(ENTRIES, { overview: true });
  const rows = text.split('\n').filter((l) => /\d+ 条$/.test(l));
  assert.ok(rows.length >= 2);
  const heads = rows.map((l) => displayWidth(l.slice(0, l.search(/\d+ 条$/))));
  assert.equal(new Set(heads).size, 1, `列未对齐: ${rows.join(' | ')}`);
});

test('第二层是签名列表，字段说明不在这里展开', () => {
  const text = renderHelp(helpEntries('home', ENTRIES));
  assert.match(text, /home · 首页（2 条）/);
  assert.match(text, new RegExp(APP_NAME + ' greet <name> \\[选项\\]'));
  assert.doesNotMatch(text, /大声问候/);
  assert.match(text, /--help 看完整参数/);
});

test('第三层给参数与选项表，字段说明在此展开一次', () => {
  const [entry] = helpEntries('greet', ENTRIES);
  const text = renderHelp([entry]);
  assert.match(text, /参数:/);
  // 位置参数的 .describe() 也要展开——否则 skill get 的 [ref] 只剩「可选」两个字
  assert.match(text, /<name>\s+必填 · 要问候的名字/);
  assert.match(text, /选项:/);
  assert.match(text, /--loud\s+大声问候/);
});

test('主题多种写法等价：模块 / 命令路径 / action id / 多段数组', () => {
  for (const topic of ['skill install', 'skill.install', ['skill', 'install']]) {
    const hits = helpEntries(topic, ENTRIES);
    assert.equal(hits.length, 1, `主题 ${String(topic)} 未命中单条`);
    assert.equal(hits[0].id, 'skill.install');
  }
});

test('别名也是命令的名字：help <别名> 命中同一条', () => {
  for (const topic of ['events', 'watch']) {
    const hits = helpEntries(topic, ENTRIES);
    assert.equal(hits.length, 1, `别名 ${topic} 未命中`);
    assert.equal(hits[0].id, 'platform.events');
  }
});

test('未知主题报错但不退出：错误里带可用模块，code 是 NOT_FOUND', () => {
  assert.throws(
    () => helpEntries('nope', ENTRIES),
    (err) => /未知帮助主题: nope.*可用模块/.test(err.message) && err.code === 'NOT_FOUND',
  );
});

test('restArg：签名与参数表都按 required 决定尖括号，不重复渲染', () => {
  const opt = commandEntry({
    id: 'help',
    module: 'platform',
    cli: ['help'],
    summary: '显示帮助',
    args: ['topic'],
    restArg: 'topic',
    fields: [{ name: 'topic', kind: 'string', positional: true, required: false, desc: '主题' }],
  });
  assert.equal(opt.brief, `${APP_NAME} help [topic...]`);
  const text = renderHelp([opt]);
  assert.match(text, /\[topic\.\.\.\]\s+可选，可多个/);
  assert.doesNotMatch(text, /<topic\.\.\.>/, '可选 restArg 不该显示成必填');
});
