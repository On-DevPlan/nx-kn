// 双链（[[wikilink]]）解析与 frontmatter 生成：纯逻辑，零业务语义。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

export const WIKI_RE = /\[\[([^\]]+)\]\]/g;

export const ATTACHMENT_EXTS = [
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp',
  '.pdf', '.mp4', '.mp3', '.wav', '.mov', '.webm', '.zip',
  '.tar', '.gz', '.rar', '.7z',
];

export const ILLEGAL_NAME_RE = /[*"\\/<>:?]/g;

export const DEFAULT_FRONTMATTER_KEYS = ['creatime', 'tags', 'bklink'];

const TIME_ALIASES = ['creatime', 'created', 'create_time', 'date'];
const TAG_ALIASES = ['tags', 'tag'];
const BKLINK_ALIASES = ['bklink', 'backlinks', 'backlink', 'aliases'];

const PY_SPACE_CODES = new Set([
  9, 10, 11, 12, 13, 32, 0x1c, 0x1d, 0x1e, 0x1f, 0x85, 0xa0,
  0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
  0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

export function pythonTrim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && PY_SPACE_CODES.has(s.charCodeAt(start))) start += 1;
  while (end > start && PY_SPACE_CODES.has(s.charCodeAt(end - 1))) end -= 1;
  return s.slice(start, end);
}

export function decodeVaultFile(buf: Buffer | Uint8Array): string {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    /* 继续试下一个编码 */
  }
  try {
    return new TextDecoder('gbk', { fatal: true }).decode(bytes);
  } catch {
    /* 继续 */
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export function cleanLinkTarget(raw: string): string {
  return pythonTrim(String(raw).split('#')[0]!.split('|')[0]!);
}

export function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, '');
}

export interface CodeState {
  inCode: boolean;
}

export function scanLineForLinks(
  line: string,
  state?: CodeState,
): { links: string[]; state: CodeState } {
  const st = state || { inCode: false };
  const stripped = pythonTrim(line);
  if (stripped.startsWith('```')) {
    const skip = !st.inCode;
    st.inCode = !st.inCode;
    if (skip) return { links: [], state: st };
  } else if (st.inCode) {
    return { links: [], state: st };
  }

  const cleaned = stripInlineCode(line);
  const links: string[] = [];
  for (const m of cleaned.matchAll(WIKI_RE)) {
    const t = cleanLinkTarget(m[1]!);
    if (t) links.push(t);
  }
  return { links, state: st };
}

export function splitExt(name: string): [string, string] {
  const i = name.lastIndexOf('.');
  if (i <= 0) return [name, ''];
  return [name.slice(0, i), name.slice(i)];
}

export function baseName(p: string): string {
  const s = String(p).replace(/\\/g, '/');
  const i = s.lastIndexOf('/');
  return i < 0 ? s : s.slice(i + 1);
}

export interface LinkIndex {
  byStem: Map<string, string[]>;
  byPath: Map<string, string[]>;
}

export function buildLinkIndex(relFiles: readonly string[]): LinkIndex {
  const byStem = new Map<string, string[]>();
  const byPath = new Map<string, string[]>();
  for (const rel of relFiles) {
    const [stem] = splitExt(baseName(rel));
    if (!byStem.has(stem)) byStem.set(stem, []);
    byStem.get(stem)!.push(rel);
    const [relNoExt] = splitExt(rel);
    if (!byPath.has(relNoExt)) byPath.set(relNoExt, []);
    byPath.get(relNoExt)!.push(rel);
  }
  return { byStem, byPath };
}

export function isAttachmentLink(text: string): boolean {
  const lower = String(text).toLowerCase();
  return ATTACHMENT_EXTS.some((ext) => lower.endsWith(ext));
}

export function resolveLinkTarget(link: string, index: LinkIndex): boolean {
  const noExt = link.toLowerCase().endsWith('.md') ? link.slice(0, -3) : link;
  if (index.byPath.has(noExt)) return true;
  if (index.byPath.has(link)) return true;
  const stem = baseName(noExt);
  return index.byStem.has(stem);
}

export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function sanitizeName(raw: unknown): string {
  let name = String(raw).replace(ILLEGAL_NAME_RE, '');
  name = pythonTrim(name);
  name = name.replace(/^\.+/, '').replace(/\.+$/, '');
  name = name.replace(/ {2,}/g, ' ');
  if (!name) name = `unresolved-${fnv1a(String(raw)) % 10000}`;
  return name;
}

export function formatLocalTimestamp(now: Date = new Date()): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return (
    `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ` +
    `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`
  );
}

export interface RpressTargetInfo {
  /** 相对 vault 根的目标路径（RPress 文件夹语法：A.md 的 [[bbb]] → A/bbb.md）。 */
  target: string;
  /** 出处文档的 basename 去扩展名（写进 bklink）。 */
  sourceStem: string;
  /** 目标笔记标题（链接最后一段清洗后的名字）。 */
  title: string;
}

/** `a/b` 这种带路径的双链：逐段清洗，保留层级。 */
function sanitizeLinkPath(link: string): string[] {
  return String(link)
    .split('/')
    .map((s) => sanitizeName(s))
    .filter(Boolean);
}

/**
 * 计算 RPress 落点：出处 `A.md` 的 `[[bbb]]` → `A/bbb.md`（`a/b` 带路径链接按层级展开）。
 * `prompt get` 把目标路径嵌进提示词，供 AI 命令直接 Write。
 */
export function rpressTargetFor(sourceRel: string, link: string): RpressTargetInfo {
  const segs = sanitizeLinkPath(link);
  const sourceStem = splitExt(baseName(sourceRel))[0]!;
  const d = dirname(sourceRel).replace(/\\/g, '/');
  const parent = d === '.' ? '' : d;
  const folder = parent ? `${parent}/${sourceStem}` : sourceStem;
  return {
    target: `${folder}/${segs.join('/')}.md`,
    sourceStem,
    title: segs[segs.length - 1] || sanitizeName(link),
  };
}

export interface FrontmatterOptions {
  keys?: string[];
  bklink?: string[];
  specs?: string[];
  now?: Date;
  extra?: Record<string, unknown> | null;
}

export function genFrontmatterYaml({
  keys = DEFAULT_FRONTMATTER_KEYS,
  bklink = [],
  specs = [],
  now = new Date(),
  extra = null,
}: FrontmatterOptions = {}): string {
  const ts = formatLocalTimestamp(now);
  const lines = ['---'];
  for (const key of keys) {
    const k = String(key).toLowerCase();
    if (TIME_ALIASES.includes(k)) {
      lines.push(`${key}: ${ts}`);
    } else if (TAG_ALIASES.includes(k)) {
      lines.push(`${key}: []`);
    } else if (BKLINK_ALIASES.includes(k)) {
      if (bklink.length) {
        lines.push(`${key}:`);
        const seen = new Set<string>();
        for (const entry of bklink) {
          const [stem] = splitExt(baseName(entry));
          if (seen.has(stem)) continue;
          seen.add(stem);
          lines.push(`  - "[[${stem}]]"`);
        }
      } else {
        lines.push(`${key}: []`);
      }
    } else {
      lines.push(`${key}:`);
    }
  }
  if (specs.length) {
    const seen = new Set<string>();
    const specLines: string[] = [];
    for (const entry of specs) {
      const [stem] = splitExt(baseName(String(entry)));
      if (!stem || seen.has(stem)) continue;
      seen.add(stem);
      specLines.push(`  - "[[${stem}]]"`);
    }
    if (specLines.length) lines.push('spec:', ...specLines);
  }
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (v === undefined || v === null || v === '') continue;
      lines.push(`${k}: "${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export const SCAN_SKIP_DIRS = new Set(['.obsidian', '.git', '.claude']);

export function skipScanDir(name: string): boolean {
  return SCAN_SKIP_DIRS.has(name);
}

export function skipLocateDir(name: string): boolean {
  return name.startsWith('.') || name === 'ctl';
}

export function listVaultMarkdown(
  vault: string,
  { skipDir = skipScanDir }: { skipDir?: (name: string) => boolean } = {},
): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (skipDir(e.name)) continue;
        walk(p);
      } else if (e.isFile() && e.name.endsWith('.md')) {
        out.push(p.slice(vault.length + 1).replace(/\\/g, '/'));
      }
    }
  };
  walk(vault);
  return out;
}

export function compareCodePoint(a: string, b: string): number {
  const ca = Array.from(a);
  const cb = Array.from(b);
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i += 1) {
    const x = ca[i]!.codePointAt(0)!;
    const y = cb[i]!.codePointAt(0)!;
    if (x !== y) return x < y ? -1 : 1;
  }
  return ca.length - cb.length;
}

export interface UnresolvedLink {
  link: string;
  sources: Array<{ file: string; line: number }>;
}

export function scanVaultUnresolved(
  vault: string,
  { scanRoot = '' }: { scanRoot?: string } = {},
): UnresolvedLink[] {
  const files = listVaultMarkdown(vault, { skipDir: skipScanDir });
  const index = buildLinkIndex(files);
  const scope = scanRoot ? scanRoot.replace(/\\/g, '/').replace(/\/+$/, '') : '';
  const scanFiles = scope ? files.filter((f) => f === scope || f.startsWith(`${scope}/`)) : files;
  const unresolved = new Map<string, Array<{ file: string; line: number }>>();

  for (const rel of scanFiles) {
    if (rel.startsWith('ctl/tmpl_')) continue;
    const text = readVaultText(join(vault, rel));
    const [selfStem] = splitExt(baseName(rel));
    const state: CodeState = { inCode: false };
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const { links } = scanLineForLinks(lines[i]!, state);
      for (const link of links) {
        if (isAttachmentLink(link)) continue;
        if (link === selfStem) continue;
        if (resolveLinkTarget(link, index)) continue;
        if (!unresolved.has(link)) unresolved.set(link, []);
        unresolved.get(link)!.push({ file: rel, line: i + 1 });
      }
    }
  }

  return [...unresolved.entries()]
    .sort((a, b) => compareCodePoint(a[0], b[0]))
    .map(([link, sources]) => ({ link, sources }));
}

export function findLinkSources(vault: string, linkText: string): Array<{ file: string; line: number }> {
  const files = listVaultMarkdown(vault, { skipDir: skipLocateDir });
  const hits: Array<{ file: string; line: number }> = [];
  for (const rel of files) {
    const text = readVaultText(join(vault, rel));
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      for (const m of line.matchAll(WIKI_RE)) {
        if (cleanLinkTarget(m[1]!) === linkText) hits.push({ file: rel, line: i + 1 });
      }
    }
  }
  return hits;
}

export function readVaultText(path: string): string {
  try {
    return decodeVaultFile(readFileSync(path));
  } catch {
    return '';
  }
}

export function dirExists(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function findVaultRoot(start: string): string | null {
  let p = resolve(start);
  for (;;) {
    try {
      if (statSync(join(p, '.obsidian')).isDirectory()) return p;
    } catch {
      /* 不是 vault 根，继续往上 */
    }
    const parent = dirname(p);
    if (parent === p) return null;
    p = parent;
  }
}
