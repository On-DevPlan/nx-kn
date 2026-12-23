// 外部抓取引擎 Skill Seekers 的进程驱动。
// 分层位置：core（零业务语义）。
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import { join } from 'node:path';

export const SKILL_SEEKERS_ENV = 'NX_KN_SKILL_SEEKERS_CMD';

export const SKILL_SEEKERS_TIMEOUT_MS = 30 * 60 * 1000;

const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

export interface Candidate {
  bin: string;
  args: string[];
  source: string;
}

export function candidateCommands(env: NodeJS.ProcessEnv = process.env): Candidate[] {
  const raw = env && env[SKILL_SEEKERS_ENV];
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
  return [
    { bin: 'skill-seekers', args: [], source: 'path' },
    { bin: 'uvx', args: ['--from', 'skill-seekers', 'skill-seekers'], source: 'uvx' },
  ];
}

export function describeCandidate(c: Candidate): string {
  return c.args.length ? `${c.bin} ${c.args.join(' ')}` : c.bin;
}

export interface SkillSeekersResult {
  ok: boolean;
  code: number | string;
  stdout: string;
  stderr: string;
  bin: string | null;
  via: string | null;
  tried: string[];
  error?: string;
  elapsedMs: number;
}

export function runSkillSeekers(
  args: readonly string[],
  { cwd, timeoutMs = SKILL_SEEKERS_TIMEOUT_MS, env = process.env }: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<SkillSeekersResult> {
  const candidates = candidateCommands(env);

  return new Promise((resolve_) => {
    const tried: string[] = [];
    let idx = 0;

    const next = (): void => {
      const c = candidates[idx++];
      if (!c) {
        resolve_({
          ok: false,
          code: 127,
          stdout: '',
          stderr: '',
          bin: null,
          via: null,
          tried,
          error:
            `找不到 skill-seekers（已尝试：${tried.join(' / ')}）\n` +
            `  装它：pip install skill-seekers（需 Python 3.10+），或确保 uv/uvx 可用\n` +
            `  换引擎：--engine node（用内置的纯 Node 抓取，不需要 Python）\n` +
            `  指定命令：环境变量 ${SKILL_SEEKERS_ENV}`,
          elapsedMs: 0,
        });
        return;
      }

      const started = Date.now();
      let stdout = '';
      let stderr = '';
      let overLimit = false;
      tried.push(describeCandidate(c));

      let done = false;
      const finish = (code: number | string, error?: Error & { code?: number | string }): void => {
        if (done) return;
        done = true;
        clearTimer();
        resolve_({
          ok: !error && code === 0,
          code: error ? (error.code ?? 1) : code,
          stdout,
          stderr: stderr || (error ? String(error.message || error) : ''),
          bin: c.bin,
          via: c.source,
          tried,
          error: error ? String(error.message || error) : undefined,
          elapsedMs: Date.now() - started,
        });
      };

      let child;
      try {
        child = spawn(c.bin, [...c.args, ...args], {
          cwd,
          windowsHide: true,
          shell: false,
        });
      } catch {
        next();
        return;
      }

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              try {
                child.kill();
              } catch {
                /* 已经退了 */
              }
            }, timeoutMs)
          : null;
      timer?.unref?.();
      const clearTimer = (): void => {
        if (timer) clearTimeout(timer);
      };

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
      child.on('error', (err: Error & { code?: string }) => {
        if (err && (err.code === 'ENOENT' || err.code === 'EACCES' || err.code === 'EINVAL')) {
          if (done) return;
          done = true;
          clearTimer();
          next();
          return;
        }
        finish(1, err);
      });
      child.on('close', (code: number | null) => {
        if (overLimit) {
          if (done) return;
          done = true;
          clearTimer();
          resolve_({
            ok: false,
            code: 1,
            stdout,
            stderr,
            bin: c.bin,
            via: c.source,
            tried,
            error: `skill-seekers 输出超过 ${MAX_OUTPUT_BYTES} 字节，已中止`,
            elapsedMs: Date.now() - started,
          });
          return;
        }
        finish(code === null ? 124 : code, undefined);
      });
    };

    next();
  });
}

export async function listMarkdownFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && /\.md$/i.test(e.name)) out.push(p);
    }
  };
  await walk(dir);
  return out;
}

export async function probeSkillSeekers({ env = process.env } = {}): Promise<{
  available: boolean;
  via: string | null;
  bin: string | null;
  tried: string[];
  error?: string;
}> {
  const r = await runSkillSeekers(['--help'], { timeoutMs: 120_000, env });
  return {
    available: r.ok,
    via: r.via,
    bin: r.bin,
    tried: r.tried,
    error: r.ok ? undefined : r.error || r.stderr || `退出码 ${r.code}`,
  };
}
