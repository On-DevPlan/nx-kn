// 内置关键词检索（zg 可选时的回退引擎）。
//
// zg 不在本机时 kb query 不再不可用：这条纯 Node 路径直接在 vault 的 md 里做
// 关键词命中（正则扫行 + 上下文片段），返回与 zg 解析结果同形的一组 hits，
// 上层合并/排序/渲染一行都不用改。它是**降级方案**而非替代：
// 没有语义（vector）召回，命中质量只到「字面出现」为止。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { VAULT_EXCLUDES } from './paths.js';
import { INDEX_DIR } from './zg.js';

const MAX_FILES = 20_000;
const MAX_SNIPPET_LINES = 8;

const SKIP_DIRS = new Set([...VAULT_EXCLUDES, INDEX_DIR, 'node_modules', '.git']);

export function fallbackTerms(query: string): string[] {
  const q = String(query || '').trim();
  if (!q) return [];
  const out = new Set<string>();
  for (const part of q.split(/\s+/).filter(Boolean)) {
    if (part.length >= 2) out.add(part.toLowerCase());
  }
  // 中文无空格：按 2-gram 补词，避免整句当一个词
  for (const m of q.matchAll(/[㐀-䶿一-鿿]+/g)) {
    const s = m[0];
    for (let i = 0; i + 2 <= s.length; i++) {
      const gram = s.slice(i, i + 2);
      if (gram !== q.toLowerCase()) out.add(gram);
    }
  }
  return [...out];
}

function walkMd(root: string): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length && out.length < MAX_FILES) {
    const cur = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
        stack.push(join(cur, e.name));
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        out.push(join(cur, e.name));
        if (out.length >= MAX_FILES) break;
      }
    }
  }
  return out;
}

function headingAbove(lines: string[], at: number): { heading: string | null; level: number | null } {
  for (let i = at; i >= 0; i--) {
    const m = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(lines[i] ?? '');
    if (m) return { heading: m[2] ?? null, level: m[1] ? m[1].length : null };
  }
  return { heading: null, level: null };
}

export interface FallbackHit {
  n: number;
  matchedBy: string[];
  score: number;
  path: string;
  start: number;
  end: number;
  heading: string | null;
  headingLevel: number | null;
  snippet: string;
}

export interface FallbackResult {
  hits: FallbackHit[];
  elapsedMs: number;
}

export function fallbackQuery({
  dir,
  text,
  limit = 7,
  preview = 'short',
}: {
  dir: string;
  text: string;
  limit?: number;
  preview?: string;
}): FallbackResult {
  const started = Date.now();
  const terms = fallbackTerms(text);
  if (!terms.length) return { hits: [], elapsedMs: 0 };

  const scored: Array<{ file: string; score: number; start: number; end: number; lines: string[]; allLines: string[] }> = [];
  for (const file of walkMd(dir)) {
    let raw: string;
    try {
      const st = statSync(file);
      if (st.size > 4 * 1024 * 1024) continue;
      raw = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const lines = raw.split(/\r?\n/);
    const hitIdx: number[] = [];
    let matchedTerms = 0;
    const seenTerms = new Set<string>();
    for (let i = 0; i < lines.length; i++) {
      const lower = (lines[i] ?? '').toLowerCase();
      let any = false;
      for (const t of terms) {
        if (lower.includes(t)) {
          any = true;
          if (!seenTerms.has(t)) {
            seenTerms.add(t);
            matchedTerms++;
          }
        }
      }
      if (any) hitIdx.push(i);
    }
    if (!hitIdx.length) continue;
    // 合并相邻命中行成片段（间隔 ≤ 2 行并进同一段）
    const segs: Array<[number, number]> = [];
    for (const i of hitIdx) {
      const last = segs[segs.length - 1];
      if (last && i - last[1] <= 2) last[1] = i;
      else segs.push([i, i]);
    }
    const score = matchedTerms / terms.length;
    for (const [a, b] of segs.slice(0, 3)) {
      const start = Math.max(0, a - 1);
      const end = Math.min(lines.length - 1, b + 1);
      scored.push({ file, score, start, end, lines: lines.slice(start, end + 1), allLines: lines });
    }
  }

  scored.sort((x, y) => y.score - x.score || x.file.localeCompare(y.file) || x.start - y.start);
  const hits: FallbackHit[] = scored.slice(0, Math.max(limit, 1)).map((h, i) => {
    const rel = h.file.slice(dir.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    const hd = headingAbove(h.allLines, h.start);
    const snippet =
      preview === 'none'
        ? ''
        : (preview === 'short' ? h.lines.slice(0, Math.min(h.lines.length, MAX_SNIPPET_LINES)) : h.lines).join('\n');
    return {
      n: i + 1,
      matchedBy: ['keyword'],
      score: h.score,
      path: rel,
      start: h.start + 1,
      end: h.end + 1,
      heading: hd.heading,
      headingLevel: hd.level,
      snippet,
    };
  });

  return { hits, elapsedMs: Date.now() - started };
}
