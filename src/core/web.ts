// 网页解析与清洗：把「一个文档站的 HTML」变成「干净 markdown」。
// 分层位置：core（零业务语义）。
import { load } from 'cheerio';
import TurndownService from 'turndown';
// @ts-expect-error -- 无类型声明的 CJS 包（见 src/types/turndown-plugin-gfm.d.ts）
import * as gfmModule from 'turndown-plugin-gfm';

const gfm = (gfmModule as unknown as { gfm?: unknown; default?: { gfm?: unknown } }).gfm
  || (gfmModule as unknown as { default?: { gfm?: unknown } }).default?.gfm;

// ---- URL ----

export function normalizeUrl(input: unknown, base?: string): string | null {
  if (input === undefined || input === null) return null;
  let u: URL;
  try {
    u = base ? new URL(String(input), base) : new URL(String(input));
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  return u.toString();
}

export function originOf(url: unknown): string | null {
  try {
    return new URL(String(url)).origin;
  } catch {
    return null;
  }
}

export function sameOrigin(a: unknown, b: unknown): boolean {
  const oa = originOf(a);
  const ob = originOf(b);
  return !!oa && !!ob && oa === ob;
}

export function sitemapCandidates(startUrl: string): string[] {
  const o = originOf(startUrl);
  if (!o) return [];
  return [`${o}/sitemap.xml`];
}

// ---- 内容类型 ----

export function isHtmlContentType(ct: unknown): boolean {
  if (!ct) return false;
  const s = String(ct).toLowerCase();
  return s.includes('text/html') || s.includes('application/xhtml+xml');
}

export function isXmlContentType(ct: unknown): boolean {
  if (!ct) return false;
  return String(ct).toLowerCase().includes('xml');
}

// ---- sitemap ----

export function parseSitemap(xml: unknown): { isIndex: boolean; isUrlset: boolean; locs: string[] } {
  const text = String(xml || '');
  const locs = [...text.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)]
    .map((m) => m[1]!.trim())
    .filter(Boolean);

  const hasUrlset = /<urlset[\s>]/i.test(text);
  const hasIndex = /<sitemapindex[\s>]/i.test(text);
  const allXml = locs.length > 0 && locs.every((l) => /\.xmlz?($|\?)/i.test(l) || /\.xml/i.test(l));
  const isIndex = hasIndex || (!hasUrlset && allXml);

  return { isIndex, isUrlset: hasUrlset || (!hasIndex && !allXml), locs };
}

// ---- 正文抽取 ----

const NOISE_SELECTORS = [
  'script', 'style', 'noscript', 'template', 'link', 'meta',
  'iframe', 'nav', 'footer', 'header', 'aside', 'form', 'button',
  'img', 'svg', 'canvas',
  '.sidebar', '.side-bar', '.sidebar-content', '.sidebar-wrapper',
  '.nav', '.navbar', '.nav-bar', '.menu', '.toc', '.table-of-contents',
  '.breadcrumbs', '.breadcrumb', '.pagination', '.pager', '.page-nav',
  '.prev-next', '.next-prev', '.edit-link', '.edit-page-link', '.edit-this-page',
  '.doc-footer', '.page-footer', '.announcement', '.skip-link',
  '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
  '[role="search"]', '[aria-hidden="true"]',
].join(', ');

const ROOT_SELECTORS = [
  'main',
  'article',
  '[role="main"]',
  '#content',
  '.theme-default-content',
  '.vp-doc',
  '.markdown-body',
  '.md-content',
  '.doc-content',
  '.content',
];

const MIN_ROOT_TEXT = 200;

type CheerioRoot = ReturnType<typeof load>;
type CheerioSel = ReturnType<CheerioRoot>;

function absoluteAttrs($: CheerioRoot, $root: CheerioSel, baseUrl: string): void {
  const absolutize = (sel: string, attr: string): void => {
    $root.find(sel).each((_, el) => {
      const v = $(el).attr(attr);
      if (!v) return;
      const abs = normalizeUrl(v, baseUrl);
      if (abs) $(el).attr(attr, abs);
    });
  };
  absolutize('a[href]', 'href');
  absolutize('img[src]', 'src');
}

function pickRoot($: CheerioRoot): CheerioSel {
  let best: CheerioSel | null = null;
  let bestLen = -1;
  for (const sel of ROOT_SELECTORS) {
    const $c = $(sel).first();
    if (!$c.length) continue;
    const len = $c.text().trim().length;
    if (len >= MIN_ROOT_TEXT) return $c;
    if (len > bestLen) {
      best = $c;
      bestLen = len;
    }
  }
  return best || $('body');
}

function makeTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  if (typeof gfm === 'function') td.use(gfm as never);
  td.addRule('emptyLink', {
    filter: (node) => node.nodeName === 'A' && !node.textContent.trim() && !node.querySelector('img'),
    replacement: () => '',
  });
  return td;
}

let sharedTurndown: TurndownService | null = null;

export function htmlToMarkdown(
  html: unknown,
  { url }: { url?: string } = {},
): { title: string | null; markdown: string; links: string[] } {
  const $ = load(String(html || ''));
  const title = $('title').first().text().trim() || $('h1').first().text().trim() || null;

  const baseUrl = url || undefined;
  const links = new Set<string>();
  $('a[href]').each((_, el) => {
    const abs = normalizeUrl($(el).attr('href'), baseUrl);
    if (abs) links.add(abs);
  });

  $(NOISE_SELECTORS).remove();

  const $root = pickRoot($);
  if (baseUrl) absoluteAttrs($, $root, baseUrl);

  if (!sharedTurndown) sharedTurndown = makeTurndown();
  const rawMd = sharedTurndown.turndown($root.html() || '');

  return {
    title,
    markdown: tidyMarkdown(rawMd),
    links: [...links],
  };
}

export function tidyMarkdown(md: unknown): string {
  return String(md || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---- glob ----

export function globToRegExp(glob: unknown): RegExp {
  const P = '\u0000';
  const g = String(glob ?? '').split('**').join(P);
  let re = '';
  for (const c of g) {
    if (c === P) re += '\u0001';
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re.split('\u0001').join('.*') + '$');
}

export function globMatch(pattern: unknown, value: unknown): boolean {
  if (!pattern || pattern === '**') return true;
  return globToRegExp(pattern).test(String(value ?? ''));
}

export function pathOf(url: unknown): string {
  try {
    return new URL(String(url)).pathname;
  } catch {
    return String(url ?? '');
  }
}

// ---- 抓取 ----

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export interface FetchTextResult {
  ok: boolean;
  status: number;
  contentType: string;
  text?: string;
  finalUrl?: string;
  error?: string;
}

export async function fetchText(
  url: string,
  { timeoutMs = 20_000, ua, maxBytes = DEFAULT_MAX_BYTES }: { timeoutMs?: number; ua?: string; maxBytes?: number } = {},
): Promise<FetchTextResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'user-agent': ua || 'nx-kn',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      return { ok: false, status: res.status, contentType, error: `HTTP ${res.status}` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) {
      return { ok: false, status: res.status, contentType, error: `响应过大（${buf.length} 字节 > ${maxBytes}）` };
    }
    return {
      ok: true,
      status: res.status,
      contentType,
      text: buf.toString('utf8'),
      finalUrl: res.url || url,
    };
  } catch (err) {
    const e = (err || {}) as { name?: string; message?: string };
    const msg = e.name === 'AbortError' ? `超时（${timeoutMs}ms）` : String(e.message || err);
    return { ok: false, status: 0, contentType: '', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export function pageFileFor(url: unknown, baseUrl?: string): string | null {
  let u: URL;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }

  let path = decodeURIComponent(u.pathname || '/');
  const base = (() => {
    try {
      return new URL(String(baseUrl || '')).pathname || '/';
    } catch {
      return '/';
    }
  })();

  const baseDir = base.endsWith('/') ? base : base.replace(/[^/]*$/, '');
  if (baseDir && baseDir !== '/' && path.startsWith(baseDir)) {
    path = path.slice(baseDir.length);
  }

  path = path.replace(/^\/+/, '');
  if (!path || path.endsWith('/')) path += 'index';
  path = path.replace(/\.(html?|php|aspx?|jsp)$/i, '');
  if (!/\.md$/i.test(path)) path += '.md';

  const segs = path
    .split('/')
    .map((s) =>
      s
        .replace(/[<>:"|?*\u0000-\u001f]/g, '-')
        .replace(/^\.+$/, '')
        .trim(),
    )
    .filter((s) => s && s !== '.' && s !== '..')
    .map((s) => (s.length > 80 ? s.slice(0, 80) : s));

  if (!segs.length) return 'index.md';
  return segs.join('/');
}
