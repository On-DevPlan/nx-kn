// kb 域的「守护」：监听已登记的库，笔记一变就自动跑增量索引。
import * as service from './base.js';
import * as ops from './ops.js';
import { APP_NAME, watchDebounceMs } from '../../core/paths.js';
import { badInput } from '../../core/errors/index.js';
import { WATCH_ANY, watchTree } from '../../core/watch.js';

const MAX_EVENTS = 20;

interface Target {
  path: string;
  name: string;
  busy: boolean;
  dirty: boolean;
  lastAt: string | null;
  lastChanges: unknown;
  error: string | null;
  close: (() => void) | null;
}

interface Session {
  startedAt: string;
  source: string;
  debounceMs: number;
  targets: Map<string, Target>;
  events: Array<Record<string, unknown>>;
  runs: number;
  errors: number;
  stopped: boolean;
  queue: Promise<void>;
  onEvent?: (ev: Record<string, unknown>) => void;
}

let session: Session | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function pushEvent(ev: Record<string, unknown>): void {
  if (!session) return;
  session.events.unshift(ev);
  if (session.events.length > MAX_EVENTS) session.events.length = MAX_EVENTS;
  session.onEvent?.(ev);
}

export function isWatching(): boolean {
  return !!session && !session.stopped;
}

export function watchState() {
  if (!session) {
    return { running: false, startedAt: null, source: null, debounceMs: null, vaults: [], events: [], runs: 0, errors: 0 };
  }
  return {
    running: !session.stopped,
    startedAt: session.startedAt,
    source: session.source,
    debounceMs: session.debounceMs,
    vaults: [...session.targets.values()].map((t) => ({
      path: t.path,
      name: t.name,
      busy: t.busy,
      lastAt: t.lastAt,
      lastChanges: t.lastChanges,
      error: t.error || null,
    })),
    events: session.events,
    runs: session.runs,
    errors: session.errors,
  };
}

export async function startWatch({
  debounceMs,
  source = 'serve',
  onEvent,
}: { debounceMs?: number; source?: string; onEvent?: (ev: Record<string, unknown>) => void } = {}) {
  if (isWatching()) return watchState();

  const delayMs = debounceMs == null ? watchDebounceMs() : Number(debounceMs);
  const { vaults } = await service.resolveVaults({});
  const usable = vaults.filter((v) => !v.missing);
  if (!usable.length) {
    throw badInput(`没有可守护的知识库目录：先跑 ${APP_NAME} kb add <vault路径>`);
  }

  session = {
    startedAt: nowIso(),
    source,
    debounceMs: delayMs,
    targets: new Map(),
    events: [],
    runs: 0,
    errors: 0,
    stopped: false,
    queue: Promise.resolve(),
    onEvent,
  };

  for (const v of usable) {
    const t: Target = {
      path: v.path,
      name: v.name || v.path,
      busy: false,
      dirty: false,
      lastAt: null,
      lastChanges: null,
      error: null,
      close: null,
    };
    const h = watchTree(v.path, {
      delayMs,
      onBatch: (files) => onChange(t, files),
      onError: ({ error }) => onWatchError(t, error),
    });
    t.close = h.close;
    t.error = h.error ? String((h.error as { message?: string }).message || h.error) : null;
    session.targets.set(v.path, t);
    if (t.error) {
      session.errors++;
      pushEvent({ type: 'error', at: nowIso(), vault: t.path, vaultName: t.name, error: `监听失败：${t.error}` });
    }
  }

  return watchState();
}

export function stopWatch() {
  if (!session) return watchState();
  for (const t of session.targets.values()) t.close?.();
  session.stopped = true;
  const snap = watchState();
  session = null;
  return { ...snap, running: false };
}

function onWatchError(t: Target, err: unknown): void {
  const s = session;
  if (!s || s.stopped) return;
  t.error = String((err as { message?: string })?.message || err);
  s.errors++;
  pushEvent({
    type: 'error',
    at: nowIso(),
    vault: t.path,
    vaultName: t.name,
    error: `监听出错（已自动重挂，若持续出现请检查该目录权限）：${t.error}`,
  });
}

function onChange(t: Target, files: string[]): void {
  const s = session;
  if (!s || s.stopped) return;
  t.error = null;

  const known = files.filter((f) => f !== WATCH_ANY);
  pushEvent({
    type: 'detected',
    at: nowIso(),
    vault: t.path,
    vaultName: t.name,
    count: known.length,
    files: known.slice(0, 8),
    unknown: files.includes(WATCH_ANY),
  });

  if (t.busy) {
    t.dirty = true;
    return;
  }
  runIndex(t);
}

function runIndex(t: Target): Promise<void> {
  const s = session;
  if (!s) return Promise.resolve();
  t.busy = true;
  s.queue = s.queue.then(async () => {
    if (s.stopped) {
      t.busy = false;
      return;
    }
    try {
      const r = await ops.index({ root: t.path });
      const one = (r.results || [])[0] || null;
      t.lastAt = nowIso();
      t.lastChanges = one?.changes || null;
      s.runs++;
      pushEvent({
        type: 'indexed',
        at: t.lastAt,
        vault: t.path,
        vaultName: t.name,
        changes: t.lastChanges,
        elapsedMs: one?.elapsedMs ?? null,
      });
    } catch (err) {
      s.errors++;
      pushEvent({ type: 'error', at: nowIso(), vault: t.path, vaultName: t.name, error: String((err as { message?: string })?.message || err) });
    } finally {
      t.busy = false;
      if (t.dirty && !s.stopped) {
        t.dirty = false;
        runIndex(t);
      }
    }
  });
  return s.queue;
}

export function formatEvent(ev: Record<string, unknown>): string {
  const ts = new Date(String(ev.at)).toLocaleTimeString('zh-CN', { hour12: false });
  const who = `[${String(ev.vaultName)}]`;
  if (ev.type === 'detected') {
    return `[${ts}] ${who} 检测到变化：${ev.count ? `${ev.count} 个文件` : '未知文件名'}`;
  }
  if (ev.type === 'indexed') {
    const c = ev.changes as { added?: number; modified?: number; deleted?: number; unchanged?: number } | null;
    const ch = c
      ? `新增 ${c.added ?? 0} / 改动 ${c.modified ?? 0} / 删除 ${c.deleted ?? 0} / 未变 ${c.unchanged ?? 0}`
      : '（zg 未给出统计）';
    return `[${ts}] ${who} 已增量更新：${ch}（${((Number(ev.elapsedMs) || 0) / 1000).toFixed(1)}s）`;
  }
  return `[${ts}] ${who} 出错：${String(ev.error)}`;
}

export async function runWatchForeground({
  debounceMs,
  log = console.log,
}: { debounceMs?: number; log?: (s: string) => void } = {}) {
  const st = await startWatch({
    debounceMs,
    source: 'cli',
    onEvent: (ev) => {
      if (ev.type === 'detected') return;
      log(formatEvent(ev));
    },
  });

  log(`${APP_NAME} 守护已启动 —— 监听 ${st.vaults.length} 个知识库，笔记一变就自动增量索引`);
  for (const v of st.vaults) {
    log(`  [${v.name}] ${v.path}${v.error ? `   ⚠ 监听失败：${v.error}` : ''}`);
  }
  log(`防抖 ${st.debounceMs}ms · 按 Ctrl+C 停止`);

  await new Promise<void>((resolveForever) => {
    const bye = () => {
      stopWatch();
      log('\n守护已停止');
      resolveForever();
    };
    process.once('SIGINT', bye);
    process.once('SIGTERM', bye);
  });
}
