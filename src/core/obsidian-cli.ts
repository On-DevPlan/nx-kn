// 外部 obsidian CLI 的进程驱动：探测 + 调用未解析链接列表。
// 分层位置：core（零业务语义）。永不抛，只回 { ok, ... }。
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, delimiter } from 'node:path';

export const OBSIDIAN_CLI_ENV = 'NX_KN_OBSIDIAN_CMD';
export const OBSIDIAN_CLI_OFF_ENV = 'NX_KN_OBSIDIAN_CLI';

const SCAN_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

export interface ObsidianCliCommand {
  bin: string;
  args: string[];
  source: string;
}

export function cliDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env && env[OBSIDIAN_CLI_OFF_ENV];
  if (!v) return false;
  const s = String(v).trim().toLowerCase();
  return s === '0' || s === 'false' || s === 'no' || s === 'off';
}

export function candidateCommands(env: NodeJS.ProcessEnv = process.env): ObsidianCliCommand[] {
  const raw = env && env[OBSIDIAN_CLI_ENV];
  if (raw && String(raw).trim()) {
    const v = String(raw).trim();
    if (v.startsWith('[')) {
      try {
        const arr = JSON.parse(v) as unknown;
        if (Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string')) {
          const [bin, ...args] = arr as string[];
          return [{ bin: bin!, args, source: 'env' }];
        }
      } catch {
        /* JSON 坏了就按「单路径」处理 */
      }
    }
    return [{ bin: v, args: [], source: 'env' }];
  }
  return [{ bin: 'obsidian', args: [], source: 'path' }];
}

export function resolveOnPath(
  bin: string,
  env: NodeJS.ProcessEnv = process.env,
): { path: string; realName: string } | null {
  if (bin.includes('/') || bin.includes('\\')) {
    try {
      return { path: bin, realName: basename(bin) };
    } catch {
      return null;
    }
  }
  const pathEnv = env.PATH || env.Path || env.path || '';
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];
  for (const d of dirs) {
    for (const ext of exts) {
      const p = join(d, bin + ext);
      try {
        if (!statSync(p).isFile()) continue;
      } catch {
        continue;
      }
      let realName = basename(p);
      try {
        const hit = readdirSync(d).find((n) => n.toLowerCase() === (bin + ext).toLowerCase());
        if (hit) realName = hit;
      } catch {
        /* 读不到目录就退回拼出来的名字 */
      }
      return { path: p, realName };
    }
  }
  return null;
}

const GUI_BASENAME = 'Obsidian.exe';

const UNSUPPORTED_MARKERS = ['better CLI support', 'installer is out of date'];

export function looksLikeGui(resolved: { realName?: string } | null): boolean {
  if (!resolved) return false;
  return resolved.realName === GUI_BASENAME;
}

export async function obsidianRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return true;
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  try {
    const { stdout } = await run('tasklist', ['/FI', 'IMAGENAME eq Obsidian.exe', '/NH'], { timeout: 10_000 });
    return /Obsidian\.exe/i.test(stdout);
  } catch {
    return true;
  }
}

export interface ObsidianCliProbe {
  available: boolean;
  bin?: string;
  reason?: string;
}

let probeCache: ObsidianCliProbe | null = null;

export async function probeObsidianCli({
  env = process.env,
  force = false,
}: { env?: NodeJS.ProcessEnv; force?: boolean } = {}): Promise<ObsidianCliProbe> {
  if (probeCache && !force) return probeCache;

  if (cliDisabled(env)) {
    probeCache = { available: false, reason: `环境变量 ${OBSIDIAN_CLI_OFF_ENV} 已关闭外部 CLI` };
    return probeCache;
  }

  const c = candidateCommands(env)[0]!;
  const resolved = resolveOnPath(c.bin, env);
  if (!resolved) {
    probeCache = { available: false, reason: `PATH 上没有 ${c.bin} 命令` };
    return probeCache;
  }

  if (looksLikeGui(resolved) && !(await obsidianRunning())) {
    probeCache = {
      available: false,
      bin: resolved.path,
      reason: `${resolved.realName} 是 Obsidian 图形界面本体且当前没在运行 —— 调它会把 Obsidian 启动起来，故跳过`,
    };
    return probeCache;
  }

  probeCache = { available: true, bin: resolved.path };
  return probeCache;
}

export interface RunProcessResult {
  ok: boolean;
  code: number | string;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface ObsidianUnresolvedResult {
  ok: boolean;
  items: unknown[];
  error?: string;
}

export async function runObsidianUnresolved(
  vault: string,
  { env = process.env }: { env?: NodeJS.ProcessEnv } = {},
): Promise<ObsidianUnresolvedResult> {
  const c = candidateCommands(env)[0]!;
  const r = await runProcess(c.bin, [...c.args, 'unresolved', 'verbose', 'format=json'], {
    cwd: vault,
    timeoutMs: SCAN_TIMEOUT_MS,
    env,
  });

  const blob = `${r.stdout}\n${r.stderr}`;

  for (const marker of UNSUPPORTED_MARKERS) {
    if (blob.includes(marker)) {
      return {
        ok: false,
        items: [],
        error: `obsidian 命令行不受支持（${marker}）——它的回答不可信`,
      };
    }
  }

  if (!r.ok) {
    return { ok: false, items: [], error: `obsidian CLI 退出码 ${r.code}${r.stderr ? '：' + r.stderr.trim() : ''}` };
  }

  const start = blob.indexOf('[');
  const end = blob.lastIndexOf(']');
  if (start < 0 || end <= start) {
    if (blob.includes('No unresolved links found.')) return { ok: true, items: [] };
    return { ok: false, items: [], error: 'obsidian CLI 输出里没有 JSON 数组' };
  }
  try {
    const items = JSON.parse(blob.slice(start, end + 1)) as unknown;
    if (!Array.isArray(items)) return { ok: false, items: [], error: 'obsidian CLI 输出不是数组' };
    return { ok: true, items };
  } catch (e) {
    return { ok: false, items: [], error: `obsidian CLI 输出解析失败：${(e as { message?: string })?.message || e}` };
  }
}

function runProcess(
  bin: string,
  args: string[],
  { cwd, timeoutMs, env = process.env }: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<RunProcessResult> {
  return new Promise((resolve_) => {
    let stdout = '';
    let stderr = '';
    let overLimit = false;
    let done = false;

    const finish = (code: number | string, error?: Error & { code?: number | string }): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve_({
        ok: !error && code === 0,
        code: error ? (error.code ?? 1) : code,
        stdout,
        stderr: stderr || (error ? String(error.message || error) : ''),
        error: error ? String(error.message || error) : undefined,
      });
    };

    let child;
    try {
      child = spawn(bin, args, { cwd, windowsHide: true, shell: false, env });
    } catch (err) {
      finish(1, err as Error);
      return;
    }

    const timer =
      timeoutMs && timeoutMs > 0
        ? setTimeout(() => {
            try {
              child.kill();
            } catch {
              /* 已经退了 */
            }
          }, timeoutMs)
        : null;
    timer?.unref?.();

    const take = (buf: Buffer | string, which: string): void => {
      if (which === 'out') stdout += String(buf);
      else stderr += String(buf);
      if (stdout.length + stderr.length > MAX_OUTPUT_BYTES) {
        overLimit = true;
        try {
          child.kill();
        } catch {
          /* 已经退了 */
        }
      }
    };

    child.stdout?.on('data', (b: Buffer) => take(String(b), 'out'));
    child.stderr?.on('data', (b: Buffer) => take(String(b), 'err'));
    child.on('error', (err) => finish(1, err));
    child.on('close', (code) => {
      if (overLimit) {
        finish(1, new Error(`输出超过 ${MAX_OUTPUT_BYTES} 字节，已中止`));
        return;
      }
      finish(code === null ? 124 : code, undefined);
    });
  });
}

export function resetObsidianCliProbe(): void {
  probeCache = null;
}

export function commandExists(bin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const r = resolveOnPath(bin, env);
  return !!(r && existsSync(r.path));
}
