// 文件监听基元：路径过滤 + 事件合并（防抖）+ fs.watch 封装。
// 分层位置：core（零业务语义）。
import { watch as fsWatch, readdirSync } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { VAULT_EXCLUDES } from './paths.js';
import { INDEX_DIR } from './zg.js';

export const WATCH_IGNORED_DIRS = [...VAULT_EXCLUDES, INDEX_DIR];

const MD_RE = /\.md$/i;

export function shouldWatchRelPath(rel: unknown): boolean {
  if (typeof rel !== 'string' || !rel) return false;
  const segs = rel.split(/[\\/]+/).filter((s) => s && s !== '.');
  if (!segs.length) return false;

  for (const dir of segs.slice(0, -1)) {
    if (dir.startsWith('.') || WATCH_IGNORED_DIRS.includes(dir)) return false;
  }
  const file = segs[segs.length - 1]!;
  if (file.startsWith('.')) return false;
  return MD_RE.test(file);
}

export interface Batcher {
  push(name: string): void;
  flushNow(): void;
  pendingCount(): number;
  dispose(): void;
}

export function createBatcher({
  delayMs = 1500,
  onFlush,
  timers,
}: {
  delayMs?: number;
  onFlush?: (files: string[]) => void;
  timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
} = {}): Batcher {
  const t = timers || { setTimeout, clearTimeout };
  let pending = new Set<string>();
  let handle: ReturnType<typeof setTimeout> | null = null;

  const flush = (): void => {
    handle = null;
    if (!pending.size) return;
    const files = [...pending];
    pending = new Set();
    onFlush?.(files);
  };

  return {
    push(name: string): void {
      pending.add(String(name));
      if (handle) t.clearTimeout(handle);
      handle = t.setTimeout(flush, delayMs);
    },
    flushNow(): void {
      if (handle) {
        t.clearTimeout(handle);
        handle = null;
      }
      flush();
    },
    pendingCount: () => pending.size,
    dispose(): void {
      if (handle) t.clearTimeout(handle);
      handle = null;
      pending = new Set();
    },
  };
}

export const WATCH_ANY = '*';

export function shouldSkipDirName(name: unknown): boolean {
  return String(name).startsWith('.') || WATCH_IGNORED_DIRS.includes(String(name));
}

const RESCAN_DELAY_MS = 200;

export interface WatchTreeOptions {
  delayMs?: number;
  onBatch?: (files: string[]) => void;
  onError?: (info: { dir: string; error: unknown }) => void;
  watchImpl?: typeof fsWatch;
  readdirImpl?: typeof readdirSync;
  rescanDelayMs?: number;
}

export interface WatchHandle {
  dirs: () => string[];
  rescan: () => void;
  close: () => void;
  error: unknown;
}

export function watchTree(dir: string, options: WatchTreeOptions = {}): WatchHandle {
  const {
    delayMs = 1500,
    onBatch,
    onError,
    watchImpl,
    readdirImpl,
    rescanDelayMs = RESCAN_DELAY_MS,
  } = options;
  const w = watchImpl || fsWatch;
  const read = readdirImpl || readdirSync;
  const rootAbs = resolve(dir);
  const batch = createBatcher({ delayMs, onFlush: (files) => onBatch?.(files) });

  const watchers = new Map<string, FSWatcher>();
  const errorDirs = new Set<string>();
  let firstError: unknown = null;
  let closed = false;
  let rescanHandle: ReturnType<typeof setTimeout> | null = null;

  function report(absDir: string, err: unknown): void {
    if (!firstError) firstError = err;
    if (errorDirs.has(absDir)) return;
    errorDirs.add(absDir);
    try {
      onError?.({ dir: absDir, error: err });
    } catch {
      /* 回调自己出错不该影响监听 */
    }
  }

  function drop(absDir: string): void {
    const watcher = watchers.get(absDir);
    if (!watcher) return;
    watchers.delete(absDir);
    try {
      watcher.close();
    } catch {
      /* 已经关过了 */
    }
  }

  function add(absDir: string): void {
    if (closed || watchers.has(absDir)) return;
    let watcher: FSWatcher;
    try {
      watcher = w(absDir, { recursive: false }, (eventType, filename) =>
        onEvent(absDir, eventType, filename),
      );
      watcher.on?.('error', (err) => {
        report(absDir, err);
        drop(absDir);
        scheduleRescan();
      });
    } catch (err) {
      report(absDir, err);
      return;
    }
    watchers.set(absDir, watcher);
    errorDirs.delete(absDir);
  }

  function onEvent(absDir: string, eventType: string, filename: string | Buffer | null): void {
    if (closed) return;
    if (eventType === 'rename') scheduleRescan();
    if (filename == null) {
      batch.push(WATCH_ANY);
      return;
    }
    const rel = relative(rootAbs, join(absDir, String(filename)));
    if (shouldWatchRelPath(rel)) batch.push(rel);
  }

  function scheduleRescan(): void {
    if (closed || rescanHandle) return;
    rescanHandle = setTimeout(() => {
      rescanHandle = null;
      scan();
    }, rescanDelayMs);
    rescanHandle.unref?.();
  }

  function scan(): void {
    if (closed) return;
    const seen = new Set<string>();
    const stack = [rootAbs];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);

      let entries: Array<{ name: string; isDirectory(): boolean }> | null = null;
      try {
        entries = read(cur, { withFileTypes: true }) as unknown as Array<{ name: string; isDirectory(): boolean }>;
      } catch (err) {
        report(cur, err);
        drop(cur);
        continue;
      }

      add(cur);
      for (const e of entries || []) {
        if (!e?.isDirectory?.()) continue;
        if (shouldSkipDirName(e.name)) continue;
        stack.push(join(cur, e.name));
      }
    }

    for (const absDir of [...watchers.keys()]) {
      if (!seen.has(absDir)) drop(absDir);
    }
  }

  scan();

  return {
    dirs: () => [...watchers.keys()].sort(),
    rescan: scan,
    close(): void {
      closed = true;
      if (rescanHandle) clearTimeout(rescanHandle);
      rescanHandle = null;
      batch.dispose();
      for (const absDir of [...watchers.keys()]) drop(absDir);
      watchers.clear();
    },
    error: firstError || null,
  };
}
