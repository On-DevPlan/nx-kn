// kb 域的全部 action 声明：一条 action 一个文件，cli 与 http 同源。
import { z } from 'zod';
import { action } from '../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../runtime/action-base.js';
import * as ops from './ops.js';

const addInput = z.object({
  path: z.string().describe('知识库目录的绝对路径（位置参数）'),
  model: z.string().optional().describe('这个库建索引时打算用的 embedding 模型'),
});

export class KbAddAction extends ActionBase<typeof addInput> {
  @action({
    id: 'kb.add',
    cli: [['kb', 'add'], ['kb', 'use']],
    http: ['POST', '/api/kb/add'],
    summary: '把一个 vault 加进知识库列表（按绝对路径去重；可加多个，检索时一起搜）',
    args: ['path'],
    input: addInput,
    render: (r) =>
      [
        `[${r.name}] ${r.vault}`,
        r.note,
        `索引: ${r.indexed ? '已建' : '未建'} · 笔记约 ${r.notes} 篇 · 共 ${r.count} 个库`,
      ]
        .filter(Boolean)
        .join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.add({ path: ctx.path, model: ctx.model });
  }
}

const removeInput = z.object({
  path: z.string().describe('要从列表移除的知识库目录路径（位置参数）'),
});

export class KbRemoveAction extends ActionBase<typeof removeInput> {
  @action({
    id: 'kb.remove',
    cli: [['kb', 'remove'], ['kb', 'rm']],
    http: ['POST', '/api/kb/remove'],
    summary: '从知识库列表移除一个目录（只解除登记，不删磁盘上的索引）',
    args: ['path'],
    input: removeInput,
    render: (r) => [`已移除: ${r.removed}`, `剩余 ${r.count} 个库`, r.note].filter(Boolean).join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.remove({ path: ctx.path });
  }
}

const listInput = z.object({});

export class KbListAction extends ActionBase<typeof listInput> {
  @action({
    id: 'kb.list',
    cli: [['kb', 'list']],
    http: ['GET', '/api/kb/list'],
    summary: '列出已登记的知识库目录及其索引状态',
    input: listInput,
    render: (r) => {
      const lines = [`共 ${r.count} 个知识库`, ''];
      for (const v of r.vaults) {
        lines.push(`[${v.name}] ${v.path}${v.standby ? ' 【未参与检索】' : ''}${v.missing ? ' 【目录不存在】' : ''}`);
        lines.push(
          `    ${v.indexed ? `已索引 ${v.index?.files ?? '?'}/${v.index?.filesTotal ?? '?'} 文件` : '未建索引'}` +
            ` · 模型 ${v.model || '（未记录）'}`,
        );
      }
      return lines.join('\n');
    },
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    return ops.list();
  }
}

const indexInput = z.object({
  rebuild: z.boolean().optional().describe('全量重建索引（换 embedding 模型时必须叠加）'),
  model: z.string().optional().describe('指定本次建索引使用的模型'),
  types: z.array(z.string()).optional().describe('要索引的文件类型（默认 md）'),
  root: z.string().optional().describe('只处理这一个目录（临时指定，无需登记）'),
});

export class KbIndexAction extends ActionBase<typeof indexInput> {
  @action({
    id: 'kb.index',
    cli: [['index'], ['kb', 'index']],
    http: ['POST', '/api/kb/index'],
    summary: '对全部知识库建 / 增索引（默认增量、只收 md；--root 只处理一个；需 zg 引擎）',
    input: indexInput,
    render: (r) => {
      const lines = [`${r.rebuild ? '全量重建' : '增量更新'} ${r.count} 个库（${((r.elapsedMs || 0) / 1000).toFixed(1)}s）`];
      for (const x of r.results) {
        const c = x.changes || {};
        lines.push(
          `  [${x.name}] ${x.mode} · 模型 ${x.model || '?'} · 扫描 ${c.scanned ?? '?'} / 新增 ${c.added ?? '?'} / 未变 ${c.unchanged ?? '?'}`,
        );
      }
      if (r.missing?.length) lines.push(`目录不存在: ${r.missing.join('、')}`);
      for (const s of r.standby || []) lines.push(`未参与: [${s.name}] ${s.note}`);
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.index({ root: ctx.root, rebuild: ctx.rebuild, model: ctx.model, types: ctx.types });
  }
}

const queryInput = z.object({
  q: z.string().describe('用自然语言写的查询（位置参数）'),
  limit: z.number().optional().describe('最多返回多少条命中（默认 7）'),
  preview: z.string().optional().describe('片段长度：none / short / full（默认 short）'),
  root: z.string().optional().describe('只检索这一个目录（临时指定）'),
  engine: z.string().optional().describe('召回引擎：auto（默认，zg 在就用 zg 否则内置关键词） / zg / fallback'),
});

export class KbQueryAction extends ActionBase<typeof queryInput> {
  @action({
    id: 'kb.query',
    cli: [['query'], ['kb', 'query']],
    http: ['GET', '/api/kb/query'],
    summary: '混合检索（zg 可用时精确 + 关键词 + 语义；zg 不可用时自动回退内置关键词），跨库按分合并',
    args: ['q'],
    input: queryInput,
    output: z.object({
      status: z.string(),
      engine: z.string().optional(),
      needIndex: z.boolean().optional(),
      query: z.string().optional(),
      hits: z.array(
        z.object({
          n: z.number(),
          matchedBy: z.array(z.string()),
          score: z.number().nullable(),
          path: z.string(),
          start: z.number(),
          end: z.number(),
          heading: z.string().nullable(),
          headingLevel: z.number().nullable(),
          snippet: z.string(),
          vault: z.string().optional(),
          vaultName: z.string().optional(),
        }),
      ),
      totalHits: z.number().optional(),
      elapsedMs: z.number().optional(),
      header: z.string().optional(),
      hint: z.string().optional(),
    }),
    render: (r) => {
      if (r.needIndex) return r.hint || '还没有索引';
      const lines = [r.header || '', `命中 ${r.hits.length}/${r.totalHits} 条（引擎: ${r.engine || 'zg'}）`];
      for (const h of r.hits) {
        lines.push(
          `  #${h.n} [${h.vaultName || ''}] ${h.path}:${h.start}-${h.end}` +
            (h.score != null ? ` score=${h.score.toFixed(4)}` : '') +
            ` matchedBy=${h.matchedBy.join('+')}`,
        );
        if (h.snippet) lines.push(...h.snippet.split('\n').map((l: string) => `    ${l}`));
      }
      return lines.filter(Boolean).join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.query({
      q: ctx.q,
      limit: ctx.limit,
      preview: ctx.preview,
      root: ctx.root,
      engine: ctx.engine,
    });
  }
}

const statusInput = z.object({
  root: z.string().optional().describe('只看这一个目录的状态'),
});

export class KbStatusAction extends ActionBase<typeof statusInput> {
  @action({
    id: 'kb.status',
    cli: [['status'], ['kb', 'status']],
    http: ['GET', '/api/kb/status'],
    summary: '知识库与索引状态（zg 可用性、各库笔记数、索引覆盖度、生效模型）',
    input: statusInput,
    render: (r) => {
      const lines = [
        `zg: ${r.zg.installed ? `已安装 ${r.zg.version || ''}` : r.zg.enabled ? '未安装（可选，query 用内置关键词）' : '已通过环境变量关闭'}`,
      ];
      if (!r.configured) return lines.concat(r.hint ? [r.hint] : []).join('\n');
      const t = r.totals!;
      lines.push(`知识库: ${t.vaults} 个 · 已索引 ${t.indexed} · 待更新 ${t.stale} · 未参与 ${t.standby} · 约 ${t.notes} 篇 md`);
      for (const v of r.vaults) {
        lines.push(
          `  [${v.name}] ${v.path} · ${v.indexed ? `已索引 ${v.index?.coveragePercent ?? '?'}%` : '未建'}` +
            (v.standby ? ' 【未参与检索】' : '') +
            (v.hint ? ` — ${v.hint}` : ''),
        );
      }
      if (r.hint) lines.push('', `提示: ${r.hint}`);
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.status({ root: ctx.root });
  }
}

const watchInput = z.object({
  on: z.boolean().optional().describe('启动（true）或停止（false）守护；默认启动'),
  debounceMs: z.number().optional().describe('防抖窗口（毫秒，默认 1500）'),
});

export class KbWatchAction extends ActionBase<typeof watchInput> {
  @action({
    id: 'kb.watch',
    cli: [['watch'], ['kb', 'watch']],
    http: ['POST', '/api/kb/watch'],
    summary: '守护：常驻监听各库，笔记一变就自动跑增量索引（--on false 停止）',
    input: watchInput,
    render: (r) => (r.running ? `守护运行中 · 监听 ${r.vaults.length} 个库` : '守护已停止'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    const mod = await import('./watch.js');
    if (ctx.on === false) return mod.stopWatch();
    return mod.startWatch({ debounceMs: ctx.debounceMs, source: 'cli' });
  }
}

const watchStatusInput = z.object({});

export class KbWatchStatusAction extends ActionBase<typeof watchStatusInput> {
  @action({
    id: 'kb.watchStatus',
    cli: [['watch', 'status'], ['kb', 'watch', 'status']],
    http: ['GET', '/api/kb/watch'],
    summary: '查看守护状态（是否在跑、监听哪些库、最近刷新记录）',
    input: watchStatusInput,
    render: (r) => (r.running ? `守护运行中 · ${r.vaults.length} 个库 · 累计 ${r.runs} 次` : '守护未运行'),
  })
  override async run(_ctx: ActionInput<this['_input']>) {
    const mod = await import('./watch.js');
    return mod.watchState();
  }
}

export const ACTIONS = [
  KbAddAction,
  KbRemoveAction,
  KbListAction,
  KbIndexAction,
  KbQueryAction,
  KbStatusAction,
  KbWatchAction,
  KbWatchStatusAction,
];
