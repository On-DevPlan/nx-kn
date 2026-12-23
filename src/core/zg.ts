// zg（zvec-grep）驱动：进程调用 + 输出解析。
//
// **zg 是可选的召回引擎**：本机没装、或用户用 NX_KN_ZG=off 显式关闭时，
// kb 域会回退到内置关键词检索（core/fallback-search.ts），服务照常可用。
// 分层位置：core（零业务语义）。只回答两件事——
//   1. 怎么把 zg 跑起来（含 Windows 的 .cmd 与 cwd 约束）
//   2. zg 打出来的文字是什么意思（解析成结构，供上层与面板消费）
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { badInput, external } from './errors/index.js';

export const ZG_BIN = process.platform === 'win32' ? 'zg.cmd' : 'zg';

export const INDEX_DIR = '.zvec-grep';

export function indexDirOf(root: string): string {
  return join(root, INDEX_DIR);
}

export function hasIndex(root: string): boolean {
  try {
    const dir = indexDirOf(root);
    const st = statSync(join(dir, 'manifest.json'));
    if (!st.isFile() || st.size === 0) return false;
    return existsSync(join(dir, 'files.zvec'));
  } catch {
    return false;
  }
}

// ---- 可选开关 ----
export const ZG_ENV = 'NX_KN_ZG';

/** zg 是否被允许调用（默认允许；NX_KN_ZG=off/false/0/no/none 关闭）。 */
export function zgEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env[ZG_ENV];
  if (v === undefined || v === null || String(v).trim() === '') return true;
  const s = String(v).trim().toLowerCase();
  return !(s === '0' || s === 'false' || s === 'no' || s === 'off' || s === 'none');
}

// ---- 进程调用 ----

const CMD_UNSAFE = /["%]/;

function quoteArg(a: unknown): string {
  const s = String(a);
  return /[\s"^&|<>]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface ZgRunResult {
  ok: boolean;
  code: number | string;
  stdout: string;
  stderr: string;
  error?: string;
  elapsedMs: number;
}

export function runZg(
  args: readonly string[],
  { cwd, timeoutMs = 120_000 }: { cwd?: string; timeoutMs?: number } = {},
): Promise<ZgRunResult> {
  for (const a of args) {
    if (CMD_UNSAFE.test(String(a))) {
      throw badInput(
        `参数含不允许的字符（" 或 %）: ${a} —— Windows 下这些字符会改变命令行语义，请改写措辞后重试`,
      );
    }
  }

  return new Promise((resolve_) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    const finish = (code: number | string, error?: Error & { code?: number | string }) =>
      resolve_({
        ok: !error && code === 0,
        code: error ? (error.code ?? 1) : code,
        stdout,
        stderr: stderr || (error && error.code === 'ENOENT' ? String(error.message) : ''),
        error: error ? String(error.message) : undefined,
        elapsedMs: Date.now() - started,
      });

    let child;
    if (process.platform === 'win32') {
      const line = `"${[ZG_BIN, ...args].map(quoteArg).join(' ')}"`;
      child = spawn('cmd.exe', ['/d', '/s', '/c', line], {
        cwd,
        windowsHide: true,
        windowsVerbatimArguments: true,
        timeout: timeoutMs,
      });
    } else {
      child = spawn('sh', ['-c', [ZG_BIN, ...args].map(quoteArg).join(' ')], {
        cwd,
        timeout: timeoutMs,
      });
    }

    child.stdout?.on('data', (c: Buffer) => {
      stdout += c;
    });
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c;
    });
    child.on('error', (err) => finish(1, err));
    child.on('close', (code) => finish(code === null ? 124 : code));
  });
}

export interface ZgProbe {
  installed: boolean;
  enabled: boolean;
  version: string | null;
  error?: string;
}

export async function probe(): Promise<ZgProbe> {
  if (!zgEnabled()) {
    return { installed: false, enabled: false, version: null, error: `已通过 ${ZG_ENV} 关闭 zg` };
  }
  const r = await runZg(['version'], { timeoutMs: 20_000 });
  const version = r.ok ? (r.stdout.trim().split('\n')[0] || '').trim() : null;
  return {
    installed: r.ok,
    enabled: true,
    version: version || null,
    error: r.ok ? undefined : r.stderr || r.error || `zg version 退出码 ${r.code}`,
  };
}

export function assertZgOk(r: ZgRunResult, what: string): ZgRunResult {
  if (r.ok) return r;
  const detail = (r.stderr || r.stdout || r.error || '').trim().split('\n').slice(0, 8).join('\n');
  throw external(`${what}失败（zg 退出码 ${r.code}）${detail ? '：\n' + detail : ''}`);
}

// ---- 输出解析 ----

export interface ZgStatus {
  configured: boolean;
  ready: boolean;
  stale: boolean;
  root: string | null;
  coveragePercent: number | null;
  files: number | null;
  filesTotal: number | null;
  entities: number | null;
  truncated: number | null;
  pending: number | null;
  failed: number | null;
  changes: { added: number; modified: number; deleted: number } | null;
  embedding: { model: string | null; dims: number; metric: string | null } | null;
  storage: string | null;
  next: string | null;
}

export function parseStatus(stdout: string): ZgStatus {
  const text = String(stdout || '');
  const num = (re: RegExp): number | null => {
    const m = text.match(re);
    return m && m[1] ? Number(String(m[1]).replace(/,/g, '')) : null;
  };
  const coverage = text.match(/Coverage\s+[^\d\n]*(\d+)%\s+([\d,]+)\s*\/\s*([\d,]+)\s+files/);
  const dims = text.match(/([\d,]+)\s+dimensions\s*(?:·|•)?\s*(\w+)?/);
  const queue = text.match(/Queue\s+([\d,]+)\s+pending\s*\S*\s*([\d,]+)\s+failed/);
  const changes = text.match(
    /Changes\s+([\d,]+)\s+added\s*\S*\s*([\d,]+)\s+modified\s*\S*\s*([\d,]+)\s+deleted/,
  );

  return {
    configured: !/index is not configured/i.test(text),
    ready: /index is ready/i.test(text),
    stale: /needs an update/i.test(text),
    root: (text.match(/^\s{2}([A-Za-z]:[\\/][^\s]*|\/[^\s]*)\s*$/m) || [])[1] || null,
    coveragePercent: coverage ? Number(coverage[1]) : null,
    files: coverage ? Number(coverage[2]!.replace(/,/g, '')) : null,
    filesTotal: coverage ? Number(coverage[3]!.replace(/,/g, '')) : null,
    entities: num(/Entities\s+([\d,]+)/),
    truncated: num(/Truncated\s+([\d,]+)/),
    pending: queue ? Number(queue[1]!.replace(/,/g, '')) : null,
    failed: queue ? Number(queue[2]!.replace(/,/g, '')) : null,
    changes: changes
      ? {
          added: Number(changes[1]!.replace(/,/g, '')),
          modified: Number(changes[2]!.replace(/,/g, '')),
          deleted: Number(changes[3]!.replace(/,/g, '')),
        }
      : null,
    embedding: dims
      ? {
          model: (text.match(/Embedding\s+(\S+)/) || [])[1] || null,
          dims: Number(dims[1]!.replace(/,/g, '')),
          metric: dims[2] || null,
        }
      : null,
    storage: (text.match(/Storage\s+(.+)$/m) || [])[1]?.trim() || null,
    next: (text.match(/Next\s+(.+)$/m) || [])[1]?.trim() || null,
  };
}

export interface IndexSummary {
  scanned: number | null;
  added: number | null;
  modified: number | null;
  changed: number | null;
  unchanged: number | null;
  deleted: number | null;
  failed: number | null;
  entities: number | null;
  durationMs: number | null;
}

export function parseIndexSummary(stdout: string): IndexSummary {
  const text = String(stdout || '');
  const pick = (word: string): number | null => {
    const m = text.match(new RegExp('([\\d,]+)\\s+' + word + '\\b'));
    return m ? Number(m[1]!.replace(/,/g, '')) : null;
  };
  const ent = text.match(/entities\s+([\d,]+)/i);
  const dur = text.match(/duration\s+([\d.]+)\s*(ms|s)\b/);

  return {
    scanned: pick('scanned'),
    added: pick('added'),
    modified: pick('modified'),
    changed: pick('changed'),
    unchanged: pick('unchanged'),
    deleted: pick('deleted'),
    failed: pick('failed'),
    entities: ent ? Number(ent[1]!.replace(/,/g, '')) : null,
    durationMs: dur ? Math.round(Number(dur[1]) * (dur[2] === 's' ? 1000 : 1)) : null,
  };
}

export interface QueryHit {
  n: number;
  matchedBy: string[];
  score: number | null;
  path: string;
  start: number;
  end: number;
  heading: string | null;
  headingLevel: number | null;
  snippet: string;
}

export interface QueryGroup {
  n: number;
  flag: string;
  query: string;
  hits: number | null;
}

export interface ParsedQuery {
  groups: QueryGroup[];
  hits: QueryHit[];
  notes: string[];
  declaredGroups: number | null;
}

const HIT_RE = /^#(\d+)\s+matchedBy=(\S+)\s+(?:score=([\d.eE+-]+)\s+)?(.+):(\d+)-(\d+)\s*$/;
const GROUP_RE = /^Q(\d+)\s+\[([^\]]+)\]:\s*(.*)$/;
const SNIPPET_RE = /^(\d+)\t(.*)$/;

export function parseQuery(stdout: string): ParsedQuery {
  const groups: QueryGroup[] = [];
  const hits: QueryHit[] = [];
  const notes: string[] = [];
  let cur: QueryHit | null = null;

  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.replace(/\r$/, '');

    const hit = line.match(HIT_RE);
    if (hit) {
      const score = hit[3] === undefined ? NaN : Number(hit[3]);
      cur = {
        n: Number(hit[1]),
        matchedBy: hit[2]!.split('+').filter(Boolean),
        score: Number.isFinite(score) ? score : null,
        path: hit[4]!,
        start: Number(hit[5]),
        end: Number(hit[6]),
        heading: null,
        headingLevel: null,
        snippet: '',
      };
      hits.push(cur);
      continue;
    }

    const group = line.match(GROUP_RE);
    if (group) {
      cur = null;
      groups.push({
        n: Number(group[1]),
        flag: group[2]!,
        query: group[3]!.trim(),
        hits: null,
      });
      continue;
    }

    const hitsCount = line.match(/^hits:\s*(\d+)\s*$/);
    if (hitsCount) {
      if (groups.length) groups[groups.length - 1]!.hits = Number(hitsCount[1]);
      cur = null;
      continue;
    }

    if (cur) {
      const level = line.match(/^heading_level:\s*(\d+)\s*$/);
      if (level) {
        cur.headingLevel = Number(level[1]);
        continue;
      }
      const heading = line.match(/^heading:\s*(.*)$/);
      if (heading) {
        cur.heading = heading[1]!.trim() || null;
        continue;
      }
      const snip = line.match(SNIPPET_RE);
      if (snip) {
        cur.snippet += (cur.snippet ? '\n' : '') + snip[2]!;
        continue;
      }
    }

    const note = line.match(/^(results|background_refresh|status|[a-z_]*warning):\s*(.*)$/i);
    if (note) notes.push(line.trim());
  }

  const dg = String(stdout || '').match(/^query groups \((\d+)\)/m);
  return {
    groups,
    hits,
    notes,
    declaredGroups: dg && dg[1] ? Number(dg[1]) : null,
  };
}
