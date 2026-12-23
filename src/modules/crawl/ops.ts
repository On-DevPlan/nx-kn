// crawl 域：内置 Node 引擎与 Skill Seekers 引擎的抓取实现，以及 run 分派。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { badInput, external, notFound } from '../../core/errors/index.js';
import { mutateStore } from '../../core/store.js';
import { APP_NAME, CRAWL_UA, crawlDelayMs, sourceDirOf } from '../../core/paths.js';
import {
  SKILL_SEEKERS_TIMEOUT_MS,
  describeCandidate,
  listMarkdownFiles,
  runSkillSeekers,
} from '../../core/skill-seekers.js';
import {
  fetchText,
  globMatch,
  htmlToMarkdown,
  isHtmlContentType,
  normalizeUrl,
  originOf,
  pageFileFor,
  parseSitemap,
  pathOf,
  sameOrigin,
  sitemapCandidates,
} from '../../core/web.js';
import {
  DEFAULT_ENGINE,
  ENGINE_SS,
  ENGINES,
  firstHeading,
  isDir,
  pruneStalePages,
  readManifest,
  sha256,
  storedSources,
  writeManifest,
  yamlScalar,
} from './service.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function engineOf(rec: { engine?: string } | null | undefined, override?: string): string {
  const e = override || (rec && rec.engine) || DEFAULT_ENGINE;
  return (ENGINES as readonly string[]).includes(e) ? e : DEFAULT_ENGINE;
}

async function collectSitemap(
  smUrl: string,
  xml: string,
  origin: string | null,
  out: string[],
  seenSitemaps: Set<string>,
  depth: number,
): Promise<void> {
  if (depth > 3 || out.length >= 5000) return;
  const parsed = parseSitemap(xml);
  if (parsed.isIndex) {
    for (const loc of parsed.locs) {
      if (seenSitemaps.has(loc) || out.length >= 5000) continue;
      seenSitemaps.add(loc);
      const r = await fetchText(loc, { ua: CRAWL_UA, timeoutMs: 15_000 });
      if (!r.ok || !r.text) continue;
      await collectSitemap(loc, r.text, origin, out, seenSitemaps, depth + 1);
    }
    return;
  }
  for (const loc of parsed.locs) {
    const n = normalizeUrl(loc, smUrl);
    if (n && sameOrigin(n, origin)) out.push(n);
  }
}

interface RunOneResult {
  mode: string;
  stats: { added: number; updated: number; unchanged: number; failed: number; skipped: number; removed: number };
  failures: Array<{ url: string; error: string }>;
  pages: number;
  produced: number;
  note?: string | null;
  removed: string[];
}

const DEFAULT_MAX = 200;

async function runOneViaNode(s: {
  name: string;
  url: string;
  include: string;
  max: number;
}, { rebuild }: { rebuild?: boolean }): Promise<RunOneResult> {
  const dir = sourceDirOf(s.name);
  await fsp.mkdir(dir, { recursive: true });

  const manifest = (await readManifest(dir)) || {};
  const sameEngine = manifest.engine !== ENGINE_SS;
  const prev = (!rebuild && sameEngine && (manifest.pages as Record<string, { file: string; hash: string }> | undefined)) || {};
  const next: Record<string, { file: string; hash: string; title: string | null }> = {};
  const fresh = new Set<string>();

  const stats = { added: 0, updated: 0, unchanged: 0, failed: 0, skipped: 0, removed: 0 };
  const failures: Array<{ url: string; error: string }> = [];
  const delay = crawlDelayMs();
  let firstReq = true;
  const wait = async (): Promise<void> => {
    if (firstReq) {
      firstReq = false;
      return;
    }
    if (delay > 0) await sleep(delay);
  };

  const onFail = (u: string, error: unknown): void => {
    stats.failed++;
    failures.push({ url: u, error: String(error || '未知错误') });
  };

  const onPage = async (u: string, html: string): Promise<{ links: string[] }> => {
    const { title, markdown, links } = htmlToMarkdown(html, { url: u });
    if (!markdown.trim()) {
      stats.skipped++;
      return { links };
    }

    let file = pageFileFor(u, s.url) || 'index.md';
    const clash = Object.entries(next).some(([k, v]) => k !== u && v && v.file === file);
    if (clash) file = file.replace(/\.md$/i, '') + '-' + sha256(u).slice(0, 8) + '.md';

    const hash = sha256(markdown);
    const prevRec = prev[u];
    const absFile = join(dir, file);
    const existed = existsSync(absFile);

    if (prevRec && prevRec.hash === hash && prevRec.file === file && existed) {
      stats.unchanged++;
    } else {
      const body =
        '---\n' +
        `source: ${yamlScalar(u)}\n` +
        `title: ${yamlScalar(title || '')}\n` +
        `fetchedAt: ${new Date().toISOString()}\n` +
        '---\n\n' +
        markdown +
        '\n';
      await fsp.mkdir(dirname(absFile), { recursive: true });
      await fsp.writeFile(absFile, body, 'utf8');
      if (existed || prevRec) stats.updated++;
      else stats.added++;
    }

    next[u] = { file, hash, title: title || null };
    fresh.add(file);
    return { links };
  };

  let mode = 'bfs';
  let urlList: string[] | null = null;
  for (const sm of sitemapCandidates(s.url)) {
    const r = await fetchText(sm, { ua: CRAWL_UA, timeoutMs: 15_000 });
    if (!r.ok || !r.text) continue;
    if (!/<\/?(urlset|sitemapindex)/i.test(r.text)) continue;
    const raw: string[] = [];
    await collectSitemap(sm, r.text, originOf(s.url), raw, new Set(), 0);
    const filtered = [...new Set(raw)].filter(
      (u) => sameOrigin(u, s.url) && globMatch(s.include, pathOf(u)),
    );
    if (filtered.length) {
      urlList = filtered.slice(0, s.max);
      mode = 'sitemap';
      break;
    }
  }

  if (urlList) {
    for (const u of urlList) {
      await wait();
      const r = await fetchText(u, { ua: CRAWL_UA });
      if (!r.ok) {
        onFail(u, r.error);
        continue;
      }
      if (!isHtmlContentType(r.contentType)) {
        onFail(u, `非 HTML（${r.contentType || '未知类型'}）`);
        continue;
      }
      await onPage(u, r.text!);
    }
  } else {
    const seen = new Set<string>();
    const queue = [s.url];
    urlList = [];
    while (queue.length && urlList.length < s.max) {
      const u = queue.shift()!;
      if (seen.has(u)) continue;
      seen.add(u);
      await wait();
      const r = await fetchText(u, { ua: CRAWL_UA });
      if (!r.ok) {
        onFail(u, r.error);
        continue;
      }
      if (!isHtmlContentType(r.contentType)) {
        onFail(u, `非 HTML（${r.contentType || '未知类型'}）`);
        continue;
      }
      if (!globMatch(s.include, pathOf(u))) continue;
      urlList.push(u);
      const { links } = await onPage(u, r.text!);
      for (const l of links) {
        if (sameOrigin(l, s.url) && !seen.has(l) && globMatch(s.include, pathOf(l))) queue.push(l);
      }
    }
  }

  const produced = stats.added + stats.updated + stats.unchanged;
  if (produced === 0) {
    const hadContent = existsSync(join(dir, 'index.md')) || Object.keys(prev).length > 0;
    if (!hadContent) {
      const detail = failures.slice(0, 5).map((f) => `${f.url} —— ${f.error}`).join('\n  ');
      throw external(
        `没有抓到任何页面（源：${s.url}）${stats.failed ? `\n  失败 ${stats.failed} 次：\n  ` + detail : ''}\n` +
          `  检查地址是否可访问、是否为静态 HTML；需要 JS 渲染的站点内置引擎不支持——` +
          `可改用 skill-seekers：${APP_NAME} crawl run --name ${s.name} --engine skill-seekers`,
      );
    }
  }

  const removed = produced > 0 ? await pruneStalePages(dir, manifest, fresh) : [];
  stats.removed = removed.length;

  await writeManifest(dir, {
    name: s.name,
    url: s.url,
    engine: 'node',
    enhanceLevel: null,
    agent: null,
    include: s.include,
    max: s.max,
    createdAt: manifest.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    via: mode,
    pages: next,
  });

  return { mode, stats, failures, pages: Object.keys(next).length, produced, removed };
}

async function pickSkillSeekersOutput(scratch: string, name: string): Promise<string | null> {
  const outRoot = join(scratch, 'output');
  const named = join(outRoot, String(name));
  if (await isDir(named)) return named;

  let dirs: string[] = [];
  try {
    const entries = await fsp.readdir(outRoot, { withFileTypes: true });
    dirs = entries.filter((e) => e.isDirectory()).map((e) => join(outRoot, e.name));
  } catch {
    dirs = [];
  }
  if (dirs.length === 1) return dirs[0]!;
  if (dirs.length > 1) {
    const stamped: Array<{ d: string; t: number }> = [];
    for (const d of dirs) {
      try {
        stamped.push({ d, t: (await fsp.stat(d)).mtimeMs });
      } catch {
        /* 竞态 */
      }
    }
    stamped.sort((a, b) => b.t - a.t);
    if (stamped.length) return stamped[0]!.d;
  }

  const hit = (await listMarkdownFiles(scratch)).find((p) => basename(p) === 'SKILL.md');
  return hit ? dirname(hit) : null;
}

function withFrontmatter(body: unknown, sourceUrl: string): string {
  const text = String(body ?? '');
  if (/^---\s*\r?\n/.test(text)) return text;
  return (
    '---\n' +
    `source: ${yamlScalar(sourceUrl)}\n` +
    'engine: skill-seekers\n' +
    `fetchedAt: ${new Date().toISOString()}\n` +
    '---\n\n' +
    text.replace(/^\s+/, '') +
    '\n'
  );
}

async function runOneViaSkillSeekers(
  s: {
    name: string;
    url: string;
    kind: string;
    include: string;
    max: number;
    enhanceLevel: number;
    agent: string | null;
  },
  { rebuild }: { rebuild?: boolean },
): Promise<RunOneResult> {
  const dir = sourceDirOf(s.name);
  await fsp.mkdir(dir, { recursive: true });

  const manifest = (await readManifest(dir)) || {};
  const sameEngine = manifest.engine === ENGINE_SS;
  const prev = (!rebuild && sameEngine && (manifest.pages as Record<string, { file: string; hash: string }> | undefined)) || {};
  const next: Record<string, { file: string; hash: string; title: string | null }> = {};
  const fresh = new Set<string>();

  const stats = { added: 0, updated: 0, unchanged: 0, failed: 0, skipped: 0, removed: 0 };
  const failures: Array<{ url: string; error: string }> = [];
  const level = Number.isInteger(s.enhanceLevel) ? s.enhanceLevel : 0;
  const isLocal = s.kind === 'local';

  const scratch = await fsp.mkdtemp(join(tmpdir(), `nx-kn-ss-${s.name}-`));
  let outDir: string | null = null;
  try {
    const args = ['create', s.url, '--name', s.name, '--enhance-level', String(level)];
    if (isLocal) args.push('--file-patterns', '*.md');
    if (s.agent) args.push('--agent', String(s.agent));

    const r = await runSkillSeekers(args, { cwd: scratch, timeoutMs: SKILL_SEEKERS_TIMEOUT_MS });
    if (!r.ok) {
      const detail = (r.stderr || r.stdout || r.error || '').trim().split('\n').slice(0, 8).join('\n  ');
      throw external(
        `skill-seekers ${isLocal ? '整理' : '抓取'}失败（源：${s.url}）${detail ? `\n  ${detail}` : ''}\n` +
          (isLocal
            ? `  本地目录源只支持 skill-seekers：检查 Python 3.10+/uv 环境，或用环境变量 NX_KN_SKILL_SEEKERS_CMD 指定调用命令`
            : `  换内置引擎重试：${APP_NAME} crawl run --name ${s.name} --engine node`),
      );
    }

    outDir = await pickSkillSeekersOutput(scratch, s.name);
    if (!outDir) {
      throw external(
        `skill-seekers 跑完了，但没有找到产出目录（预期 ${join(scratch, 'output')} 下有内容）——\n` +
          `  可能是它的输出布局变了（当前通过 ${describeCandidate({ bin: r.bin || '', args: [], source: r.via || '' })} 调用）。` +
          (isLocal
            ? `\n  本地目录源没有备选引擎，请检查 skill-seekers 版本。`
            : `\n  换内置引擎试试：${APP_NAME} crawl run --name ${s.name} --engine node`),
      );
    }

    const files = await listMarkdownFiles(outDir);
    for (const absFile of files) {
      const rel = relative(outDir, absFile).split(sep).join('/');
      if (!globMatch(s.include, '/' + rel)) {
        stats.skipped++;
        continue;
      }

      let raw: string;
      try {
        raw = await fsp.readFile(absFile, 'utf8');
      } catch (err) {
        stats.failed++;
        failures.push({ url: rel, error: String((err as { message?: string })?.message || err) });
        continue;
      }

      const hash = sha256(raw);
      const target = join(dir, rel);
      const existed = existsSync(target);
      const rec = prev[rel];

      if (rec && rec.hash === hash && existed) {
        stats.unchanged++;
      } else {
        await fsp.mkdir(dirname(target), { recursive: true });
        await fsp.writeFile(target, withFrontmatter(raw, s.url), 'utf8');
        if (existed || rec) stats.updated++;
        else stats.added++;
      }
      next[rel] = { file: rel, hash, title: firstHeading(raw) };
      fresh.add(rel);
    }
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true });
  }

  const produced = stats.added + stats.updated + stats.unchanged;
  if (produced === 0) {
    const hadContent = Object.keys(prev).length > 0 || existsSync(join(dir, 'SKILL.md'));
    if (!hadContent) {
      throw external(
        `skill-seekers 没有产出任何 markdown（源：${s.url}）\n` +
          (isLocal
            ? `  检查目录里是否有 .md 文件，以及 skill-seekers 版本是否支持本地目录`
            : `  检查地址是否可访问；或用内置引擎对比：${APP_NAME} crawl run --name ${s.name} --engine node`),
      );
    }
  }

  const max = Number(s.max) || DEFAULT_MAX;
  const note =
    produced > max
      ? `skill-seekers 不受 --max 控制：实际产出 ${produced} 页（登记上限 ${max}，未截断）`
      : null;

  const removed = produced > 0 ? await pruneStalePages(dir, manifest, fresh) : [];
  stats.removed = removed.length;

  await writeManifest(dir, {
    name: s.name,
    url: s.url,
    kind: s.kind === 'local' ? 'local' : 'web',
    engine: ENGINE_SS,
    enhanceLevel: level,
    agent: s.agent || null,
    include: s.include,
    max: s.max,
    createdAt: manifest.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    via: ENGINE_SS,
    pages: next,
  });

  return { mode: ENGINE_SS, stats, failures, pages: Object.keys(next).length, produced, note, removed };
}

async function runOne(
  s: {
    name: string;
    url: string;
    kind: string;
    include: string;
    max: number;
    enhanceLevel: number;
    agent: string | null;
    engine?: string;
  },
  { rebuild, engine }: { rebuild?: boolean; engine?: string },
) {
  if (s.kind === 'local' && engine !== undefined && engine !== null && engine !== '' && String(engine) !== ENGINE_SS) {
    throw badInput(`本地目录源只支持 skill-seekers 引擎（收到 --engine ${engine}）`);
  }
  const eng = engineOf(s, engine);
  const dir = sourceDirOf(s.name);
  const r = eng === ENGINE_SS
    ? await runOneViaSkillSeekers(s, { rebuild })
    : await runOneViaNode({ name: s.name, url: s.url, include: s.include, max: s.max }, { rebuild });

  const now = new Date().toISOString();
  let overlapsWith: string | null = null;
  await mutateStore((store) => {
    const rec = store.crawl.sources.find((x) => x.name === s.name);
    if (rec) {
      rec.lastRunAt = now;
      rec.pages = r.pages;
      rec.failed = r.stats.failed;
      rec.via = r.mode;
      rec.engine = eng as typeof rec.engine;
      rec.include = s.include;
      rec.max = s.max;
    }

    const productPath = resolve(dir);
    const existing = store.kb.vaults.find((v) => resolve(String(v.path)) === productPath);
    if (r.produced > 0) {
      if (!existing) {
        store.kb.vaults.push({
          path: dir,
          name: s.name,
          model: null,
          addedAt: now,
          origin: 'crawl',
        });
      } else if (existing.origin !== 'user') {
        existing.origin = 'crawl';
      }
    }

    const srcPath = s.url ? resolve(String(s.url)) : null;
    if (srcPath && srcPath !== productPath) {
      const srcVault = store.kb.vaults.find((v) => resolve(String(v.path)) === srcPath);
      const product = store.kb.vaults.find((v) => resolve(String(v.path)) === productPath);
      if (srcVault && product && product.origin !== 'user') {
        overlapsWith = srcVault.name || srcPath;
      }
    }
    return store.crawl.sources;
  });

  const removed = r.removed || [];
  const pruneNote = removed.length
    ? `清理 ${removed.length} 个陈旧文件（远端已删或换引擎残留）：${removed.slice(0, 5).join('、')}` +
      (removed.length > 5 ? ' 等' : '')
    : null;

  const overlapNote = overlapsWith
    ? `产物与源库 [${overlapsWith}] 内容重叠，默认不参与检索` +
      `（要索引它跑 ${APP_NAME} kb add "${dir}"；两者只要一个就够）`
    : null;

  return {
    status: 'ok',
    name: s.name,
    url: s.url,
    dir,
    kind: s.kind === 'local' ? 'local' : 'web',
    engine: eng,
    via: r.mode,
    enhanceLevel: Number.isInteger(s.enhanceLevel) ? s.enhanceLevel : 0,
    pages: r.pages,
    changes: r.stats,
    failed: r.stats.failed,
    failures: r.failures.slice(0, 20),
    removedFiles: removed,
    note: [r.note, pruneNote, overlapNote].filter(Boolean).join('；') || null,
    registered: true,
    standby: !!overlapsWith,
    overlapsWith,
    hint: `跑 ${APP_NAME} index --root "${dir}" 把抓到的内容加进索引`,
  };
}

export async function run({
  name,
  rebuild = false,
  engine,
}: { name?: string; rebuild?: boolean; engine?: string } = {}) {
  if (engine !== undefined && engine !== null && engine !== '' && !(ENGINES as readonly string[]).includes(String(engine))) {
    throw badInput(`--engine 只能是 ${ENGINES.join(' | ')}，收到: ${engine}`);
  }

  const sources = await storedSources();
  if (!sources.length) {
    throw badInput(`还没有采集源 —— 先跑 ${APP_NAME} crawl add <url> --name <名>`);
  }

  const targets = name ? sources.filter((s) => s.name === String(name)) : sources;
  if (name && !targets.length) {
    throw notFound(`没有名为 ${name} 的采集源（有：${sources.map((s) => s.name).join('、')}）`);
  }

  const results = [];
  for (const s of targets) results.push(await runOne(s, { rebuild: !!rebuild, engine }));

  return {
    status: 'ok',
    rebuild: !!rebuild,
    mode: rebuild ? 'rebuild' : 'incremental',
    count: results.length,
    results,
    totals: {
      pages: results.reduce((n, r) => n + (r.changes.added + r.changes.updated + r.changes.unchanged), 0),
      added: results.reduce((n, r) => n + r.changes.added, 0),
      updated: results.reduce((n, r) => n + r.changes.updated, 0),
      unchanged: results.reduce((n, r) => n + r.changes.unchanged, 0),
      removed: results.reduce((n, r) => n + (r.changes.removed || 0), 0),
      failed: results.reduce((n, r) => n + r.changes.failed, 0),
    },
  };
}
