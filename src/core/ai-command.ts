// AI 命令的分词与执行：core 基础设施（不认 skill / obsidian 业务）。
//
// 为什么需要分词：用户配置的是一条命令行字符串（如 `claude -p {prompt}`），
// 而执行必须走 argv + shell:false——把整串丢给 shell 会让路径里的空格与引号
// 变成注入面。这里做最小但确定的解析：JSON 数组优先，其次引号感知的空白分词。
import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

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

export interface RunCommandOptions {
  timeoutMs?: number;
  maxBytes?: number;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** 流式回调：每收到一段 stdout / stderr 就调一次（面板实时显示终端输出）。 */
  onChunk?: (stream: 'stdout' | 'stderr', text: string) => void;
  /** 外部取消信号（HTTP 连接断开时终止子进程）。 */
  signal?: AbortSignal;
}

export function runCommand(
  argv: readonly string[],
  {
    timeoutMs = 1_200_000,
    maxBytes = 1024 * 1024,
    env = process.env,
    cwd,
    onChunk,
    signal,
  }: RunCommandOptions = {},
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
    // 按 UTF-8 解码：跨 chunk 的多字节字符不能被拆坏（中文字符串被 Buffer 边界切开）
    const outDec = new StringDecoder('utf8');
    const errDec = new StringDecoder('utf8');

    const killChild = (): void => {
      try {
        child?.kill();
      } catch {
        // 已经退出
      }
    };

    const finish = (code: number | string, error?: string): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve_({ ok: !error && code === 0, code, stdout, stderr, error, elapsedMs: Date.now() - started });
    };

    const push = (stream: 'stdout' | 'stderr', text: string): void => {
      if (!text || done) return;
      if (stream === 'stdout') stdout += text;
      else stderr += text;
      onChunk?.(stream, text);
      if (stdout.length + stderr.length > maxBytes) {
        killChild();
        finish(1, `输出超过 ${maxBytes} 字节，已中止`);
      }
    };

    const onAbort = (): void => {
      killChild();
      finish(124, '已取消（连接断开）');
    };

    let child: ChildProcess | undefined;
    try {
      // stdin 必须 ignore：默认 pipe 且没人关它，会读 stdin 的 CLI（如 `claude -p`）
      // 会等 3 秒后打一行 "no stdin data received" 警告；ignore 让子进程立刻看到 EOF。
      child = spawn(argv[0]!, argv.slice(1), {
        cwd,
        windowsHide: true,
        shell: false,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish(1, String((err as { message?: string })?.message || err));
      return;
    }

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        killChild();
        finish(124, `超时（${timeoutMs}ms）`);
      }, timeoutMs);
      timer.unref?.();
    }

    child.stdout?.on('data', (b: Buffer) => push('stdout', outDec.write(b)));
    child.stderr?.on('data', (b: Buffer) => push('stderr', errDec.write(b)));
    child.on('error', (err: Error & { code?: string }) => {
      if (err && err.code === 'ENOENT') {
        finish(127, `找不到命令: ${argv[0]}`);
        return;
      }
      finish(1, String(err?.message || err));
    });
    child.on('close', (code: number | null) => {
      push('stdout', outDec.end());
      push('stderr', errDec.end());
      finish(code === null ? 124 : code);
    });
  });
}
