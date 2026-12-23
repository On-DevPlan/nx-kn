// obsidian 域：未解析双链修复（RPress 文件夹语法）与 AI 命令触发。
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput, type ActionRunMeta } from '../../../runtime/action-base.js';
import * as repairSvc from '../repair.js';
import * as aiSvc from '../ai.js';

const repairInput = z.object({
  link: z.string().optional().describe('只修这一个未解析双链（缺省 = 全部）'),
  source: z.string().optional().describe('只在出自这个文件的链接里修（相对 vault 根）'),
  'dry-run': z.boolean().optional().describe('只预演，不写任何文件'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianRepairAction extends ActionBase<typeof repairInput> {
  @action({
    id: 'obsidian.repair',
    cli: ['obsidian', 'repair'],
    http: ['POST', '/api/obsidian/repair'],
    summary:
      '按 RPress 文件夹语法补全未解析双链：出处 A 文档 → 建 A/ 目录 → 写 A/<链接>.md（自动 frontmatter）',
    args: ['link'],
    input: repairInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      dryRun: z.boolean(),
      unresolved: z.number(),
      count: z.number(),
      created: z.number(),
      planned: z.number(),
      targets: z.array(
        z.object({
          link: z.string(),
          source: z.string(),
          target: z.string(),
          created: z.boolean(),
          reason: z.string().optional(),
        }),
      ),
      skipped: z.array(
        z.object({
          link: z.string(),
          source: z.string(),
          target: z.string(),
          created: z.boolean(),
          reason: z.string().optional(),
        }),
      ),
      note: z.string(),
    }),
    render: (r) => {
      const lines = [
        `vault: ${r.vault}`,
        `未解析 ${r.unresolved} 个 · ${r.dryRun ? '将创建' : '已创建'} ${r.count} 个目标`,
      ];
      for (const t of r.targets) {
        lines.push(`  ${r.dryRun ? 'plan' : 'ok  '} [[${t.link}]] ← ${t.source}  →  ${t.target}`);
      }
      for (const t of r.skipped) lines.push(`  skip [[${t.link}]] → ${t.target}（${t.reason || '已存在'}）`);
      lines.push('', r.note);
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return repairSvc.repair({
      link: ctx.link,
      source: ctx.source,
      dryRun: ctx['dry-run'],
      flagVault: ctx.vault,
    });
  }
}

const aiInput = z.object({
  prompt: z.string().optional().describe('自定义提示词（缺省 = 按 repair skill 生成一段修复指令）'),
  file: z.string().optional().describe('优先处理的笔记路径（相对 vault 根）'),
  link: z.string().optional().describe('优先处理的未解析双链'),
  timeout: z.number().optional().describe('超时秒数（默认 1200 = 20 分钟，上限 3600）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianAiAction extends ActionBase<typeof aiInput> {
  @action({
    id: 'obsidian.ai',
    cli: ['obsidian', 'ai'],
    http: ['POST', '/api/obsidian/ai'],
    summary:
      '按 settings.aiCommand 起一个 AI 子进程执行修复（如 claude -p {prompt}）；返回命令、退出码与输出摘录',
    input: aiInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string().nullable(),
      command: z.string(),
      exitCode: z.number(),
      ok: z.boolean(),
      elapsedMs: z.number(),
      stdout: z.string(),
      stderr: z.string(),
      error: z.string().nullable(),
      warning: z.string().nullable(),
      prompt: z.string(),
    }),
    render: (r) =>
      [
        `命令: ${r.command}`,
        `退出码 ${r.exitCode} · ${r.ok ? '成功' : '失败'} · ${(r.elapsedMs / 1000).toFixed(1)}s`,
        r.warning ? `警告: ${r.warning}` : null,
        r.stdout ? `输出:\n${r.stdout}` : null,
        r.stderr ? `错误输出:\n${r.stderr}` : null,
        r.error ? `错误: ${r.error}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return aiSvc.ai({
      prompt: ctx.prompt,
      file: ctx.file,
      link: ctx.link,
      timeout: ctx.timeout,
      flagVault: ctx.vault,
    });
  }
}

const aiStreamInput = z.object({
  prompt: z.string().optional().describe('自定义提示词（缺省 = 按 repair skill 生成一段修复指令）'),
  file: z.string().optional().describe('优先处理的笔记路径（相对 vault 根）'),
  link: z.string().optional().describe('优先处理的未解析双链'),
  timeout: z.number().optional().describe('超时秒数（默认 1200 = 20 分钟，上限 3600）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

/** SSE 心跳间隔：面板长连期间保活（20 分钟运行不能靠首帧撑着）。 */
const AI_STREAM_HEARTBEAT_MS = 15_000;

/** 把一次 AI 执行的事件按 SSE 帧推给面板（start / stdout / stderr / done / error）。 */
async function streamAiSSE(res: ServerResponse, plan: aiSvc.AiPlan): Promise<void> {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const send = (ev: unknown): void => {
    try {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    } catch {
      /* 写失败由 close 事件收尾 */
    }
  };
  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      /* 同上 */
    }
  }, AI_STREAM_HEARTBEAT_MS);

  let finished = false;
  const ctrl = new AbortController();
  const onClose = (): void => {
    if (!finished) ctrl.abort();
  };
  res.on('close', onClose);
  send({ type: 'start', command: plan.command });
  try {
    const result = await aiSvc.runAiPlan(plan, {
      signal: ctrl.signal,
      onChunk: (stream, text) => send({ type: stream, text }),
    });
    send({ type: 'done', result });
  } catch (e) {
    send({ type: 'error', error: String((e as { message?: string })?.message || e) });
  } finally {
    finished = true;
    clearInterval(heartbeat);
    res.off('close', onClose);
    try {
      res.end();
    } catch {
      /* 连接已断开 */
    }
  }
}

/** CLI 传输：同一批事件写成 NDJSON 逐行（agent 可管道消费）。 */
async function streamAiNDJSON(plan: aiSvc.AiPlan): Promise<void> {
  const write = (ev: unknown): void => {
    process.stdout.write(JSON.stringify(ev) + '\n');
  };
  write({ type: 'start', command: plan.command });
  const result = await aiSvc.runAiPlan(plan, {
    onChunk: (stream, text) => write({ type: stream, text }),
  });
  write({ type: 'done', result });
}

export class ObsidianAiStreamAction extends ActionBase<typeof aiStreamInput> {
  @action({
    id: 'obsidian.aiStream',
    cli: ['obsidian', 'ai-stream'],
    http: ['POST', '/api/obsidian/ai/stream'],
    summary:
      '按 settings.aiCommand 起 AI 子进程并流式输出终端内容（HTTP SSE / CLI NDJSON；超时默认 20 分钟）',
    input: aiStreamInput,
    stream: true,
  })
  override async run(ctx: ActionInput<this['_input']>, opts: ActionRunMeta = {}): Promise<void> {
    // 先校验配置与准备命令（未配置 aiCommand 在这里就抛，ApiRouter 还能按 JSON 信封报错）
    const plan = await aiSvc.planAi({
      prompt: ctx.prompt,
      file: ctx.file,
      link: ctx.link,
      timeout: ctx.timeout,
      flagVault: ctx.vault,
    });
    const raw = ctx as typeof ctx & { __raw?: { res?: ServerResponse } };
    if (opts.transport === 'http' && raw.__raw?.res) {
      await streamAiSSE(raw.__raw.res, plan);
      return;
    }
    await streamAiNDJSON(plan);
  }
}
