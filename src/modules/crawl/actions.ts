// crawl 域的全部 action 声明。
import { z } from 'zod';
import { action } from '../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../runtime/action-base.js';
import * as service from './service.js';
import * as ops from './ops.js';

function engineLabel(e: string): string {
  return e === 'skill-seekers' ? 'Skill Seekers（外部）' : '内置 Node';
}

function changesLine(c: Record<string, number> | undefined): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.added) parts.push(`新增 ${c.added}`);
  if (c.updated) parts.push(`更新 ${c.updated}`);
  parts.push(`未变 ${c.unchanged}`);
  if (c.skipped) parts.push(`跳过空页 ${c.skipped}`);
  if (c.removed) parts.push(`清理 ${c.removed}`);
  return parts.join(' / ');
}

function howLine(x: Record<string, unknown>): string {
  const local = x.kind === 'local';
  const bits = [local ? '本地目录整理' : `引擎 ${engineLabel(String(x.engine))}`];
  if (!local && x.engine !== 'skill-seekers') bits.push(`方式 ${x.via === 'sitemap' ? 'sitemap' : '同域 BFS'}`);
  bits.push(`共 ${x.pages} 页`);
  return bits.join(' · ');
}

const addInput = z.object({
  url: z.string().describe('http(s) 地址或本地目录路径（位置参数）'),
  name: z.string().optional().describe('源名（留空自动推导）'),
  engine: z.enum(service.ENGINES).optional().describe('抓取引擎：node 或 skill-seekers（默认 skill-seekers）'),
  'enhance-level': z.number().optional().describe('外部引擎增强级别 0-3（0 = 纯抓取）'),
  agent: z.string().optional().describe('外部引擎增强用的 agent'),
  match: z.string().optional().describe('路径过滤 glob（默认 **）'),
  max: z.number().optional().describe('最多抓取页数（默认 200；内置引擎边界）'),
});

export class CrawlAddAction extends ActionBase<typeof addInput> {
  @action({
    id: 'crawl.add',
    cli: [['crawl', 'add']],
    http: ['POST', '/api/crawl/add'],
    summary: '登记一个采集源：文档站 URL 或本地目录（如 Obsidian vault；产物落成 markdown 目录并自动登记为知识库）',
    args: ['url'],
    input: addInput,
    render: (r) =>
      [
        `采集源: ${r.name}`,
        r.kind === 'local' ? `  本地   ${r.url}` : `  地址   ${r.url}`,
        `  引擎   ${engineLabel(r.engine)}` +
          (r.engine === 'skill-seekers' ? `（增强级别 ${r.enhanceLevel}${r.agent ? ` · agent ${r.agent}` : ''}）` : ''),
        `  落盘   ${r.dir}`,
        `  范围   ${r.include}（最多 ${r.max} 页）`,
        `  共     ${r.count} 个采集源`,
        r.hint,
      ].join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return service.add({
      url: ctx.url,
      name: ctx.name,
      engine: ctx.engine,
      enhanceLevel: ctx['enhance-level'],
      agent: ctx.agent,
      include: ctx.match,
      max: ctx.max,
    });
  }
}

const runInput = z.object({
  name: z.string().optional().describe('只抓这个源（缺省全部）'),
  engine: z.enum(service.ENGINES).optional().describe('覆盖源的既定引擎'),
  rebuild: z.boolean().optional().describe('全量重抓（默认增量）'),
});

export class CrawlRunAction extends ActionBase<typeof runInput> {
  @action({
    id: 'crawl.run',
    cli: [['crawl', 'run']],
    http: ['POST', '/api/crawl/run'],
    summary: '抓取采集源并落成 markdown（默认全部源；默认增量，只重写内容变更的页面）',
    input: runInput,
    render: (r) => {
      const lines = [
        r.rebuild ? `已全量重抓 ${r.count} 个采集源` : `已增量抓取 ${r.count} 个采集源`,
        '',
      ];
      for (const x of r.results as Array<Record<string, unknown>>) {
        lines.push(`[${x.name}] ${x.url}`);
        lines.push(`    ${howLine(x)} · ${changesLine(x.changes as Record<string, number> | undefined)}`);
        if (x.note) lines.push(`    注意 ${x.note}`);
        if (x.failed) {
          lines.push(`    失败 ${x.failed} 页：`);
          for (const f of (x.failures as Array<{ url: string; error: string }>).slice(0, 5)) {
            lines.push(`      ${f.url} —— ${f.error}`);
          }
        }
        lines.push(`    已登记为知识库：${x.dir}`);
      }
      const t = r.totals as Record<string, number>;
      lines.push('', `共写入 ${t.pages} 页（新增 ${t.added} / 更新 ${t.updated} / 未变 ${t.unchanged}）`);
      if (t.failed) lines.push(`失败 ${t.failed} 页（见上）`);
      if (t.removed) lines.push(`清理 ${t.removed} 个陈旧文件（远端已删 / 换引擎残留；手放进去的文件不受影响）`);
      if ((r.results as unknown[])[0]) lines.push('', '继续：nx-kn index 把抓到的内容加进索引');
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.run({ name: ctx.name, engine: ctx.engine, rebuild: ctx.rebuild });
  }
}

const listInput = z.object({});

export class CrawlListAction extends ActionBase<typeof listInput> {
  @action({
    id: 'crawl.list',
    cli: [['crawl', 'list']],
    http: ['GET', '/api/crawl/list'],
    summary: '列出采集源、引擎、上次抓取时间与页数',
    input: listInput,
    render: (r) => {
      if (!r.count) return '还没有采集源 —— 跑 nx-kn crawl add <url> --name <名>';
      const lines = [`共 ${r.count} 个采集源`, ''];
      for (const s of r.sources) {
        lines.push(`[${s.name}] ${s.url}${s.kind === 'local' ? '（本地目录）' : ''}`);
        lines.push(
          `    ${s.pages} 页` +
            (s.failed ? ` · 失败 ${s.failed}` : '') +
            ` · 引擎 ${engineLabel(s.engine)}` +
            (s.engine === 'skill-seekers' ? `（增强 ${s.enhanceLevel}）` : '') +
            ` · 上次抓取 ${s.lastRunAt || '（未抓取）'}` +
            ` · ${s.registered ? '已登记为知识库' : '未登记'}`,
        );
        lines.push(`    ${s.dir}`);
      }
      return lines.join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return service.list();
  }
}

const removeInput = z.object({
  name: z.string().describe('要移除的采集源名（位置参数）'),
  purge: z.boolean().optional().describe('连抓下来的文件与知识库登记一起删'),
});

export class CrawlRemoveAction extends ActionBase<typeof removeInput> {
  @action({
    id: 'crawl.remove',
    cli: [['crawl', 'remove'], ['crawl', 'rm']],
    http: ['POST', '/api/crawl/remove'],
    summary: '解登记一个采集源（默认保留抓下来的文件与索引；--purge 连文件一起删）',
    args: ['name'],
    input: removeInput,
    render: (r) =>
      [`已移除采集源: ${r.removed}`, `  剩余 ${r.count} 个采集源`, r.note ? `  ${r.note}` : null]
        .filter(Boolean)
        .join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return service.remove({ name: ctx.name, purge: ctx.purge });
  }
}

export const ACTIONS = [
  CrawlAddAction,
  CrawlRunAction,
  CrawlListAction,
  CrawlRemoveAction,
];
