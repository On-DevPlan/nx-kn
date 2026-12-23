// help 文本与命令条目的派生。从 cli.ts 拆出以控制单文件行数。
//
// 三级渐进披露，默认只给下一层的入口：
//   1. 概览  —— 有哪些模块、怎么往下钻（`nx-kn help` / `nx-kn --help`）
//   2. 模块  —— 该模块的命令签名（`nx-kn help home` / `nx-kn home --help`）
//   3. 单条  —— 参数/选项表 + 别名 + 路由（`nx-kn greet --help`）
// `--all` 保留全表，供 grep 或一次性浏览。
//
// 全部由命令表生成——help 因此不可能与实际注册的命令脱节。
// 列表里用 brief（签名，flag 只留必填的）而不是完整 usage：
// 后者带字段说明，`serve` 一条就有 150 列，会把整张表的说明列推到屏幕外。
import { readFileSync } from 'node:fs';
import { APP_NAME, STORE_ENV, storePathFromEnv } from '../core/paths.js';
import { notFound } from '../core/errors/index.js';
import { cliPathsOf, usageOf } from './spec.js';
import type { FieldDesc, FieldKind } from './zod-bridge.js';

/** 命令条目来源的公共形状（registry action 与内建命令都满足）。 */
interface HelpCommand {
  id: string;
  module?: string;
  cli?: unknown;
  http?: readonly [string, string] | null;
  summary?: string;
  fields?: readonly FieldDesc[];
  args?: readonly string[];
  restArg?: string;
}

export interface EntryArg {
  name: string;
  required: boolean;
  rest?: boolean;
  /** 字段说明（schema 上的 .describe()）：单条详情的「参数:」段从这里派生。 */
  desc?: string;
}

export interface EntryFlag {
  name: string;
  kind: FieldKind;
  required: boolean;
  default?: unknown;
  enumValues?: string[];
  /** 字段说明（schema 上的 .describe()）：单条详情的「选项:」段从这里派生。 */
  desc?: string;
}

export interface CommandEntry {
  id: string;
  module: string;
  moduleTitle?: string;
  command: string;
  usage: string;
  /** 列表用的签名：路径 + 位置参数 + 必填 flag + `[选项]`。 */
  brief: string;
  args: EntryArg[];
  flags: EntryFlag[];
  /** 除首条之外的 CLI 路径（别名）。 */
  aliases: string[];
  http: { method: string; path: string } | null;
  summary?: string;
}

const VERSION = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

// 没有模块声明的内置命令归到 platform；它不在 MODULES 里，标题只能内置。
const MODULE_TITLE_FALLBACK: Record<string, string> = { platform: '平台' };

// ---- 显示宽度：CJK 占两格，按码点算才不会错位 ----
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/;

export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) ? 2 : 1;
  return w;
}

function padRight(s: string, width: number): string {
  return s + ' '.repeat(Math.max(0, width - displayWidth(s)));
}

// 两列对齐；首列超宽时截断而不是撑开——一张表被一条长命令拉成 200 列就没人看了。
// 第二列按剩余宽度收尾：CJK 说明按显示宽度算，同一张表里长短句都不会越界。
const LINE_BUDGET = 118;

function pushRows(
  lines: string[],
  rows: readonly (readonly [string, string])[],
  maxCol: number,
): void {
  const width = Math.min(maxCol, Math.max(...rows.map(([a]) => displayWidth(a))));
  const room = Math.max(24, LINE_BUDGET - 2 - width - 2);
  for (const [a, b] of rows) {
    const cell = displayWidth(a) > width ? clip(a, width) : padRight(a, width);
    lines.push('  ' + (b ? cell + '  ' + clip(b, room) : cell));
  }
}

// 按**显示宽度**截断：slice 按码元切，CJK 会把 54 列切成 108 列，表格照样溢出。
function clip(s: string, max: number): string {
  if (displayWidth(s) <= max) return s;
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = WIDE.test(ch) ? 2 : 1;
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

// 签名里的 flag 一律用 flag 名当占位符（`--name <name>`）：
// desc 是说明文字，塞进签名会让每条命令的宽度不可预测。说明在单条详情里给。
function flagSignature(f: EntryFlag): string {
  if (f.kind === 'boolean') return `--${f.name}`;
  return `--${f.name} <${f.name}>`;
}

function briefOf(c: HelpCommand, path: readonly string[]): string {
  const fields = c.fields ?? [];
  const parts: string[] = [APP_NAME, ...path];
  for (const f of fields) {
    if (!f.positional || f.name === c.restArg) continue;
    parts.push(f.required ? `<${f.name}>` : `[${f.name}]`);
  }
  if (c.restArg) {
    const f = fields.find((x) => x.name === c.restArg);
    parts.push(f && !f.required ? `[${c.restArg}...]` : `<${c.restArg}...>`);
  }
  let optional = false;
  for (const f of fields) {
    if (f.positional) continue;
    if (f.required) parts.push(flagSignature({ ...f, name: f.name }));
    else optional = true;
  }
  if (optional) parts.push('[选项]');
  return parts.join(' ');
}

// 命令表的一行。`routes` 与 `help` 共用它，因此两张表必然同源同长——
// 面板底部的「CLI 等价」提示用的也是这个形状（经 bootstrap 下发）。
export function commandEntry(
  c: HelpCommand,
  titles?: Readonly<Record<string, string>>,
): CommandEntry {
  const paths = cliPathsOf(c);
  const [first = []] = paths;
  const module = c.module || 'platform';
  const fields = c.fields ?? [];
  const args: EntryArg[] = fields
    .filter((f) => f.positional && f.name !== c.restArg)
    .map((f) => ({ name: f.name, required: f.required, desc: f.desc }));
  if (c.restArg) {
    const f = fields.find((x) => x.name === c.restArg);
    args.push({ name: c.restArg, required: f ? f.required : true, rest: true, desc: f?.desc });
  }
  return {
    id: c.id,
    module,
    moduleTitle: titles?.[module] || MODULE_TITLE_FALLBACK[module] || undefined,
    command: APP_NAME + ' ' + first.join(' '),
    usage: usageOf(c),
    brief: briefOf(c, first),
    args,
    flags: fields
      .filter((f) => !f.positional)
      .map((f) => ({
        name: f.name,
        kind: f.kind,
        required: f.required,
        default: f.default,
        enumValues: f.enumValues,
        desc: f.desc,
      })),
    aliases: paths.slice(1).map((p) => APP_NAME + ' ' + p.join(' ')),
    http: c.http ? { method: c.http[0], path: c.http[1] } : null,
    summary: c.summary,
  };
}

// ---- 主题解析 ----

function topicText(topic: unknown): string {
  if (topic === undefined || topic === null) return '';
  if (Array.isArray(topic)) return topic.filter((x) => typeof x === 'string').join(' ').trim();
  return String(topic).trim();
}

// 解析帮助主题。既接受模块 id（home），也接受命令组（skill）、
// 完整命令路径（skill install）与 action id（skill.install）——
// 用户脑子里想的是「相关的东西」，不会去记内部命名。
// 这条路径不能报错退出：`nx-kn help <随便什么>` 失败会让最需要帮助的人卡住。
export function helpEntries(topic: unknown, all: readonly CommandEntry[]): CommandEntry[] {
  const t = topicText(topic);
  if (!t) return [...all];

  const byModule = all.filter((e) => e.module === t || e.moduleTitle === t);
  if (byModule.length) return byModule;

  // 完整路径优先于组名：`help skill install` 指的是那一条，不是整个 skill
  const exact = all.filter((e) => e.command === APP_NAME + ' ' + t);
  if (exact.length) return exact;

  const byRoot = all.filter((e) => e.command.split(' ')[1] === t);
  if (byRoot.length) return byRoot;

  // 别名也是「命令的名字」：`help watch` 应当命中 events（watch 是它的别名），
  // 否则用户敲对了别名却被告知「未知帮助主题」。
  const byAlias = all.filter((e) => e.aliases.some((a) => a === APP_NAME + ' ' + t));
  if (byAlias.length) return byAlias;

  const byId = all.filter((e) => e.id === t);
  if (byId.length) return byId;

  // 命令组名由已注册的命令表现推，不写死——模块增删时提示自动跟上。
  const roots = all.map((e) => e.command.slice(APP_NAME.length + 1).split(/\s+/)[0]!);
  const groups = [...new Set(roots.filter((r) => roots.filter((x) => x === r).length > 1))]
    .slice(0, 4)
    .join(' / ');
  const topics = [...new Set(all.map((e) => e.module))].join(', ');
  // 主题写错是用户输入问题，不是内部故障：NOT_FOUND 让 agent 能按 code 分支，
  // 而不是拿到一个笼统的 INTERNAL 去猜。
  throw notFound(`未知帮助主题: ${t}（可用模块: ${topics}；或命令组如 ${groups}）`);
}

// ---- 渲染 ----

export interface RenderOptions {
  /** 打印全表（`help --all`）。 */
  all?: boolean;
  /** 只给概览，不展开任何命令（无 topic 时）。 */
  overview?: boolean;
  /** 列表标题：用户输入的主题（`js` 与模块 `script` 不同名时用它）。 */
  label?: string;
  /** 全表，用于在单条详情里列同组命令。 */
  pool?: readonly CommandEntry[];
}

export function renderHelp(entries: CommandEntry[], opts: RenderOptions = {}): string {
  if (opts.all) return renderAll(entries, opts.label);
  if (opts.overview) return renderOverview(entries);
  if (entries.length === 1) return renderCommandDetail(entries[0]!, opts.pool);
  return renderGroup(entries, opts.label);
}

function groupByModule(entries: readonly CommandEntry[]): Map<string, CommandEntry[]> {
  const groups = new Map<string, CommandEntry[]>();
  for (const e of entries) {
    const list = groups.get(e.module) || [];
    list.push(e);
    groups.set(e.module, list);
  }
  return groups;
}

export function renderOverview(entries: CommandEntry[]): string {
  const lines: string[] = [];
  lines.push(`${APP_NAME} v${VERSION}`);
  lines.push('CLI 与 Web 面板共享同一 action 声明。');
  lines.push(`存储: ${storePathFromEnv()}    （环境变量 ${STORE_ENV} 或 --store 覆盖）`);
  lines.push('');
  lines.push('用法:');
  lines.push(`  ${APP_NAME} help              这份概览（同 ${APP_NAME} --help）`);
  lines.push(`  ${APP_NAME} help <模块>       模块内的命令（同 ${APP_NAME} <模块> --help）`);
  lines.push(`  ${APP_NAME} help <命令>       单条命令的参数（同 ${APP_NAME} <命令> --help）`);
  lines.push('');

  lines.push('模块:');
  const groups = groupByModule(entries);
  const idWidth = Math.max(...[...groups.keys()].map((k) => displayWidth(k)));
  const titleWidth = Math.max(...[...groups.values()].map((l) => displayWidth(l[0]?.moduleTitle || '')));
  for (const [id, list] of groups) {
    const title = list[0]?.moduleTitle || '';
    lines.push('  ' + padRight(id, idWidth + 2) + padRight(title, titleWidth) + '  ' + `${list.length} 条`);
  }
  lines.push('');

  // 上手示例按 id 取，命令文本仍来自命令表——不存在就自动消失，不会指到空命令。
  const picks = ['home.greet', 'home.routes', 'serve']
    .map((id) => entries.find((e) => e.id === id))
    .filter((e): e is CommandEntry => Boolean(e));
  if (picks.length) {
    lines.push('上手:');
    const width = Math.max(...picks.map((e) => displayWidth(e.brief)));
    const room = Math.max(24, LINE_BUDGET - 2 - width - 2);
    for (const e of picks) {
      lines.push('  ' + padRight(e.brief, width) + '  ' + clip(e.summary || '', room));
    }
    lines.push('');
  }

  lines.push('通用:');
  lines.push('  --json      机器可读输出（agent 模式）');
  lines.push('  --store     本次运行覆盖存储路径');
  lines.push('');
  lines.push(`全部 ${entries.length} 条命令: ${APP_NAME} help --all`);
  return lines.join('\n');
}

function renderGroup(entries: CommandEntry[], label?: string): string {
  const head = label || entries[0]?.module || '';
  const title = entries[0]?.moduleTitle;
  const lines: string[] = [];
  lines.push(`${head}${title && title !== head ? ' · ' + title : ''}（${entries.length} 条）`);
  lines.push('');

  const sorted = [...entries].sort((a, b) => a.brief.localeCompare(b.brief));
  pushRows(
    lines,
    sorted.map((e) => [e.brief, e.summary || ''] as const),
    60,
  );
  lines.push('');
  lines.push(
    `  [选项] = 该命令有可选开关；${APP_NAME} <命令> --help 看完整参数（同 ${APP_NAME} help <命令>）`,
  );
  return lines.join('\n');
}

function renderAll(entries: CommandEntry[], label?: string): string {
  // 带主题时（`help home --all`）说清是全表的**过滤子集**，别让人以为只有 6 条命令。
  const scope = label ? `（${label} 的全部 ${entries.length} 条）` : `（${entries.length} 条）`;
  const lines: string[] = [`${APP_NAME} 全部命令${scope}`, ''];
  for (const [mod, list] of groupByModule(entries)) {
    const title = list[0]?.moduleTitle;
    lines.push(`${mod}${title ? ' · ' + title : ''}:`);
    pushRows(
      lines,
      [...list]
        .sort((a, b) => a.brief.localeCompare(b.brief))
        .map((e) => [e.brief, e.summary || ''] as const),
      60,
    );
    lines.push('');
  }
  lines.push('通用:');
  lines.push('  --json      机器可读输出（agent 模式）');
  lines.push('  --store     本次运行覆盖存储路径');
  return lines.join('\n');
}

function flagNote(f: EntryFlag): string {
  const notes: string[] = [];
  if (f.desc) notes.push(f.desc);
  if (f.enumValues?.length) notes.push('可选: ' + f.enumValues.join(' | '));
  if (f.default !== undefined) notes.push('默认: ' + String(f.default));
  if (f.required) notes.push('必填');
  if (!notes.length) notes.push(f.kind === 'boolean' ? '开关' : f.kind);
  return notes.join(' · ');
}

// 单条详情：usage 用 canonical 串（与错误消息里那串逐字相同），
// 下面是位置参数与选项的表格——这才是「渐进」到第三层才付的阅读成本。
export function renderCommandDetail(e: CommandEntry, pool?: readonly CommandEntry[]): string {
  const lines: string[] = [e.usage];
  if (e.summary) lines.push('    ' + e.summary);
  lines.push('');

  if (e.args.length) {
    lines.push('参数:');
    pushRows(
      lines,
      e.args.map(
        (a) => {
          const label = a.rest ? `${a.name}...` : a.name;
          const note = a.rest
            ? a.required
              ? '必填，可多个'
              : '可选，可多个'
            : a.required
              ? '必填'
              : '可选';
          // 字段说明在第三层展开（与选项表同源，都来自 .describe()）；
          // 旧版把它和类型一起塞在一列里，CJK 下会挤成一团。
          return [a.required ? `<${label}>` : `[${label}]`, a.desc ? `${note} · ${a.desc}` : note] as const;
        },
      ),
      24,
    );
    lines.push('');
  }

  if (e.flags.length) {
    lines.push('选项:');
    const rows: (readonly [string, string])[] = e.flags.map(
      (f) =>
        [
          f.kind === 'boolean'
            ? `--${f.name}`
            : `--${f.name} <${f.enumValues?.length ? f.enumValues.join('|') : '值'}>`,
          flagNote(f),
        ] as const,
    );
    pushRows(lines, rows, 28);
    lines.push('');
  }

  if (e.aliases.length) lines.push('别名: ' + e.aliases.join('  ·  '));
  if (e.http) lines.push('对应路由: ' + e.http.method + ' ' + e.http.path);
  lines.push('所属模块: ' + e.module + (e.moduleTitle ? ' · ' + e.moduleTitle : ''));

  const siblings = (pool || []).filter((x) => x.module === e.module && x.id !== e.id);
  if (siblings.length) {
    const shown = siblings.slice(0, 4).map((x) => x.brief);
    const more = siblings.length > shown.length ? ` …同组共 ${siblings.length} 条` : '';
    lines.push('同组: ' + shown.join('  ·  ') + more);
  }
  return lines.join('\n');
}

// `nx-kn <命令> --help` 与 `nx-kn help <命令>` 走同一个渲染，避免两处漂移。
export function printCommandHelp(entry: CommandEntry, pool?: readonly CommandEntry[]): void {
  console.log(renderCommandDetail(entry, pool));
}
