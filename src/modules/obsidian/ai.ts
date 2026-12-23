// obsidian 域：按配置的 AI 命令执行一次 skill（按钮背后的动作）。
//
// 命令来自 settings.aiCommand（如 `claude -p {prompt}` 或 `["claude.exe","-p","{prompt}"]`）。
// 这里不内置任何模型调用：只负责把上下文拼成提示词、起子进程、把输出原样带回来。
import { badInput } from '../../core/errors/index.js';
import { APP_NAME } from '../../core/paths.js';
import { loadStore } from '../../core/store.js';
import { applyPrompt, displayArgv, runCommand, tokenizeCommand } from '../../core/ai-command.js';
import { resolveVault } from './base.js';

const MAX_OUTPUT = 40_000;

function clip(s: string): string {
  return s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n…（已截断，原长 ${s.length} 字符）` : s;
}

export async function ai({
  prompt,
  file,
  link,
  timeout,
  flagVault,
}: {
  prompt?: string;
  file?: string;
  link?: string;
  timeout?: number;
  flagVault?: string;
} = {}) {
  const store = await loadStore();
  const template = String((store.settings || {}).aiCommand || '').trim();
  if (!template) {
    throw badInput(
      `未配置 AI 命令 —— 跑 ${APP_NAME} settings set aiCommand="claude -p {prompt}"` +
        '（值里用 {prompt} 占位；没有占位则把提示词追加到末尾）',
    );
  }

  const { vault } = await resolveVault({ flagVault });
  const parts: string[] = [];
  if (prompt && String(prompt).trim()) {
    parts.push(String(prompt).trim());
  } else {
    parts.push(
      '请按 kn-obsidian-repair-unresolved-links 的流程修复本 vault 的未解析双链。',
      `先执行 ${APP_NAME} prompt get 取得提示词（自包含：流程、红链目标、frontmatter、校验命令），再按它执行。`,
      `vault: ${vault || '（未设置）'}`,
    );
    if (file) parts.push(`优先处理文件: ${file}`);
    if (link) parts.push(`优先处理链接: [[${link}]]`);
    parts.push(
      '把红链当读者提问，读出处上下文后直接写答案；按 RPress 文件夹语法（出处 A.md → A/<链接>.md）落盘，不要平铺到 source 同目录，写完按提示词里的校验命令确认 passed=true。',
    );
  }
  const promptText = parts.join('\n');

  const tokens = tokenizeCommand(template);
  if (!tokens.length) throw badInput('settings.aiCommand 是空命令');
  const argv = applyPrompt(tokens, promptText);
  const seconds = Number(timeout);
  const timeoutMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) * 1000 : 600_000;

  const r = await runCommand(argv, { timeoutMs, cwd: vault || process.cwd() });
  return {
    status: r.ok ? 'ok' : 'failed',
    configured: !!vault,
    vault,
    command: displayArgv(argv),
    exitCode: typeof r.code === 'number' ? r.code : -1,
    ok: r.ok,
    elapsedMs: r.elapsedMs,
    stdout: clip(r.stdout),
    stderr: clip(r.stderr),
    error: r.error || null,
    prompt: promptText,
  };
}
