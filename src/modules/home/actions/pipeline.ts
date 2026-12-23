// home.pipeline —— 一键流水线：抓取 → 更新索引（两步串联）。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import { pipeline } from '../service.js';

const input = z.object({
  target: z.string().optional().describe('本地目录、文档站 URL 或已有源名（可省略 = 全部源）'),
  rebuild: z.boolean().optional().describe('全量重抓 + 全量重建索引（默认都走增量）'),
  name: z.string().optional().describe('只抓这个源（索引步骤不受它影响）'),
});

export class PipelineAction extends ActionBase<typeof input> {
  @action({
    id: 'home.pipeline',
    cli: ['pipeline'],
    http: ['POST', '/api/pipeline/run'],
    summary: '一键流水线：抓取 → 更新索引（两步串联）。传目录/URL 未登记会自动登记；传源名只抓该源，索引仍是全局增量',
    args: ['target'],
    input,
    render: (r) => {
      const lines: string[] = [];
      for (const s of r.steps as Array<Record<string, unknown>>) {
        if (s.id === 'register') {
          if (s.status === 'failed') lines.push(`⓪ 登记：失败 —— ${s.error}`);
          else lines.push(`⓪ 登记：[${(s.result as { name: string }).name}] ${(s.result as { added: boolean }).added ? '新登记' : '已存在，复用现源'}`);
        } else if (s.id === 'crawl') {
          if (s.status === 'skipped') lines.push(`① 抓取：跳过（${s.note}）`);
          else if (s.status === 'failed') lines.push(`① 抓取：失败 —— ${s.error}`);
          else {
            const result = s.result as { count: number; totals?: Record<string, number> };
            const t = result.totals || {};
            lines.push(
              `① 抓取：${result.count} 个源 · 新增 ${t.added} / 更新 ${t.updated} / 未变 ${t.unchanged}` +
                (t.failed ? ` · 失败 ${t.failed} 页` : ''),
            );
          }
        } else if (s.id === 'index') {
          if (s.status === 'skipped') lines.push(`② 索引：跳过（${s.note}）`);
          else if (s.status === 'failed') lines.push(`② 索引：失败 —— ${s.error}`);
          else {
            const result = s.result as { count: number; results?: Array<{ index?: { files?: number; filesTotal?: number; entities?: number } }> };
            const rs = result.results || [];
            const files = rs.reduce((a, v) => a + (v.index?.files ?? 0), 0);
            const filesTotal = rs.reduce((a, v) => a + (v.index?.filesTotal ?? 0), 0);
            const entities = rs.reduce((a, v) => a + (v.index?.entities ?? 0), 0);
            lines.push(`② 索引：${result.count} 个库 · 覆盖 ${files}/${filesTotal} 文件 · ${entities} 片段`);
          }
        }
      }
      lines.push('', `用时 ${((r.elapsedMs || 0) / 1000).toFixed(1)}s · ${r.hint}`);
      if (r.status === 'failed') lines.push('（有步骤失败——细节见上；索引步骤基于抓取结果重跑一次往往无益，先修抓取）');
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return pipeline({ rebuild: ctx.rebuild, target: ctx.target, name: ctx.name });
  }
}
