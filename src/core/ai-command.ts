// AI 命令的分词与执行：core 基础设施（不认 skill / obsidian 业务）。
//
// 为什么需要分词：用户配置的是一条命令行字符串（如 `claude -p {prompt}`），
// 而执行必须走 argv + shell:false——把整串丢给 shell 会让路径里的空格与引号
// 变成注入面。这里做最小但确定的解析：JSON 数组优先，其次引号感知的空白分词。
import { spawn } from 'node:child_process';

export interface RunCommandResult {
  ok: boolean;
  code: number | string;
  stdout: string;
  stderr: string;
  error?: string;
  elapsedMs: number;
}

export function tokenizeCommand(input: string): string[] {
  const s = String(input ?? '').trim();
  if (!s) return [];
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s) as unknown;
      if (Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string')) {
        return arr as string[];
      }
    } catch {
      // 不是合法 JSON：按普通命令行处理
    }
  }

  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    if (quote) {
      if (c === quote) {
        quote = null;
      } else if (c === '\\' && i + 1 < s.length && (s[i + 1] === quote || s[i + 1] === '\\')) {
        cur += s[i + 1];
        i += 1;
      } else {
        cur += c;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      started = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (started || cur) {
        out.push(cur);
        cur = '';
        started = false;
      }
      continue;
    }
    cur += c;
    started = true;
  }
  if (started || cur) out.push(cur);
  return out;
}

/** 把 {prompt} 占位替换成实际提示词；没有占位就追加到末尾。 */
export function applyPrompt(tokens: readonly string[], prompt: string): string[] {
  let replaced = false;
  const out = tokens.map((t) => {
    if (t === '{prompt}') {
      replaced = true;
      return prompt;
    }
    return t;
  });
  if (!replaced) out.push(prompt);
  return out;
}

export function displayArgv(argv: readonly string[]): string {
  return argv
    .map((a) => (/^[\w./:\\=-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`))
    .join(' ');
}

export function runCommand(
  argv: readonly string[],
  {
    timeoutMs = 600_000,
    maxBytes = 1024 * 1024,
    env = process.env,
    cwd,
  }: { timeoutMs?: number; maxBytes?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {},
): Promise<RunCommandResult> {
  return new Promise((resolve_) => {
    if (!argv.length) {
      resolve_({ ok: false, code: 127, stdout: '', stderr: '', error: '命令为空', elapsedMs: 0 });
      return;
    }
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let done = false;
    let timer: NodeJS.Timeout | null = null;

    const finish = (code: number | string, error?: string): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve_({ ok: !error && code === 0, code, stdout, stderr, error, elapsedMs: Date.now() - started });
    };

    let child;
    try {
      child = spawn(argv[0]!, argv.slice(1), { cwd, windowsHide: true, shell: false, env });
    } catch (err) {
      finish(1, String((err as { message?: string })?.message || err));
      return;
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // 已经退出
        }
        finish(124, `超时（${timeoutMs}ms）`);
      }, timeoutMs);
      timer.unref?.();
    }

    child.stdout?.on('data', (b: Buffer) => {
      stdout += String(b);
      if (stdout.length + stderr.length > maxBytes) {
        try {
          child.kill();
        } catch {
          // 已经退出
        }
        finish(1, `输出超过 ${maxBytes} 字节，已中止`);
      }
    });
    child.stderr?.on('data', (b: Buffer) => {
      stderr += String(b);
      if (stdout.length + stderr.length > maxBytes) {
        try {
          child.kill();
        } catch {
          // 已经退出
        }
        finish(1, `输出超过 ${maxBytes} 字节，已中止`);
      }
    });
    child.on('error', (err: Error & { code?: string }) => {
      if (err && err.code === 'ENOENT') {
        finish(127, `找不到命令: ${argv[0]}`);
        return;
      }
      finish(1, String(err?.message || err));
    });
    child.on('close', (code: number | null) => finish(code === null ? 124 : code));
  });
}
