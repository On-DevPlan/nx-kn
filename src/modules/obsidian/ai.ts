// obsidian 域：按配置的 AI 命令执行一次 skill（按钮背后的动作）。
//
// 命令来自 settings.aiCommand（如 `claude -p {prompt}` 或 `["claude.exe","-p","{prompt}"]`）。
// 命令完全由用户自定义：模板含 `{prompt}` 才替换成提示词，不含就原样执行（不追任何参数）。
// 这里不内置任何模型调用：只负责起子进程、把输出原样带回来。
// 两种消费方式共用同一份 plan：ai() 等结束后一次返回；aiStream 的 action 用
// planAi + runAiPlan 边跑边把 stdout/stderr 推给面板（SSE / NDJSON）。
import { badInput } from '../../core/errors/index.js';
import { APP_NAME } from '../../core/paths.js';
import { loadStore } from '../../core/store.js';
import {
  applyPrompt,
  displayArgv,
  runCommand,
  tokenizeCommand,
  type RunCommandResult,
} from '../../core/ai-command.js';
import { resolveVault } from './base.js';

const MAX_OUTPUT = 40_000;

/** AI 命令默认超时：20 分钟（修复一轮多篇笔记的 claude -p 经常超过旧默认 10 分钟）。 */
export const DEFAULT_AI_TIMEOUT_SEC = 1200;
/** 超时上限：1 小时。 */
export const MAX_AI_TIMEOUT_SEC = 3600;

export function aiTimeoutMs(timeout?: number): number {
  const seconds = Number(timeout);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds, MAX_AI_TIMEOUT_SEC) * 1000
    : DEFAULT_AI_TIMEOUT_SEC * 1000;
}

function clip(s: string): string {
  return s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n…（已截断，原长 ${s.length} 字符）` : s;
}

export interface AiOptions {
  prompt?: string;
  file?: string;
  link?: string;
  timeout?: number;
  flagVault?: string;
}

/** 一次 AI 执行的既定计划（命令、提示词、工作目录、超时）。 */
export interface AiPlan {
  argv: string[];
  command: string;
  /** 实际注入命令的提示词；命令模板没有 `{prompt}` 占位时为空串（原样执行自定义命令）。 */
  promptText: string;
  vault: string | null;
  timeoutMs: number;
  cwd: string;
}

/** 准备一条 AI 命令：分词；模板含 {prompt} 才拼提示词并替换，否则原样执行（未配置时抛 badInput）。 */
export async function planAi({ prompt, file, link, timeout, flagVault }: AiOptions = {}): Promise<AiPlan> {
  const store = await loadStore();
  const template = String((store.settings || {}).aiCommand || '').trim();
  if (!template) {
    throw badInput(
      `未配置 AI 命令 —— 跑 ${APP_NAME} settings set aiCommand="claude -p {prompt}"` +
        '（命令完全自定义：值里可写 {prompt} 占位，会被替换成提示词；不写占位则原样执行）',
    );
  }

  const { vault } = await resolveVault({ flagVault });
  const tokens = tokenizeCommand(template);
  if (!tokens.length) throw badInput('settings.aiCommand 是空命令');

  let promptText = '';
  let argv = tokens;
  if (tokens.includes('{prompt}')) {
    const parts: string[] = [];
    if (prompt && String(prompt).trim()) {
      parts.push(String(prompt).trim());
    } else {
      parts.push(
        '请按 kn-obsidian-repair-unresolved-links 的流程修复本 vault 的未解析双链。',
        `先执行 ${APP_NAME} prompt get 取得提示词（自包含：流程、红链目标、frontmatter、写后验收命令），再按它执行。`,
        `vault: ${vault || '（未设置）'}`,
      );
      if (file) parts.push(`优先处理文件: ${file}`);
      if (link) parts.push(`优先处理链接: [[${link}]]`);
      parts.push(
        '把红链当读者提问，读出处上下文后直接写答案；按 RPress 文件夹语法（出处 A.md → A/<链接>.md）落盘，不要平铺到 source 同目录，写完按提示词里的写后验收命令确认 passed=true。',
      );
    }
    promptText = parts.join('\n');
    argv = applyPrompt(tokens, promptText);
  }
  return {
    argv,
    command: displayArgv(argv),
    promptText,
    vault: vault || null,
    timeoutMs: aiTimeoutMs(timeout),
    cwd: vault || process.cwd(),
  };
}

export interface AiResult {
  status: string;
  configured: boolean;
  vault: string | null;
  command: string;
  exitCode: number;
  ok: boolean;
  elapsedMs: number;
  stdout: string;
  stderr: string;
  error: string | null;
  prompt: string;
}

function resultOf(plan: AiPlan, r: RunCommandResult): AiResult {
  return {
    status: r.ok ? 'ok' : 'failed',
    configured: !!plan.vault,
    vault: plan.vault,
    command: plan.command,
    exitCode: typeof r.code === 'number' ? r.code : -1,
    ok: r.ok,
    elapsedMs: r.elapsedMs,
    stdout: clip(r.stdout),
    stderr: clip(r.stderr),
    error: r.error || null,
    prompt: plan.promptText,
  };
}

/** 按既定计划执行子进程；onChunk 收到实时输出（面板流式显示用），signal 可中断。 */
export async function runAiPlan(
  plan: AiPlan,
  opts: { onChunk?: (stream: 'stdout' | 'stderr', text: string) => void; signal?: AbortSignal } = {},
): Promise<AiResult> {
  const r = await runCommand(plan.argv, {
    timeoutMs: plan.timeoutMs,
    cwd: plan.cwd,
    onChunk: opts.onChunk,
    signal: opts.signal,
  });
  return resultOf(plan, r);
}

export async function ai(opts: AiOptions = {}): Promise<AiResult> {
  const plan = await planAi(opts);
  return runAiPlan(plan);
}
