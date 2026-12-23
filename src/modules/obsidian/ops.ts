// obsidian 域：scan / projects / frontmatter / check。
import { readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { APP_NAME } from '../../core/paths.js';
import {
  baseName,
  findLinkSources,
  formatLocalTimestamp,
  genFrontmatterYaml,
  listVaultMarkdown,
  pythonTrim,
  readVaultText,
  sanitizeName,
  scanVaultUnresolved,
  splitExt,
} from '../../core/obsidian-links.js';
import { cliDisabled, probeObsidianCli, runObsidianUnresolved } from '../../core/obsidian-cli.js';
import {
  OBSIDIAN_DOCS_PREFIX,
  PROJECT_NAME_FLAG,
  isDir,
  resolvePaths,
  resolveVault,
} from './base.js';
import { verifyNewNote } from './verify.js';

export function projectBindingOf(text: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text));
  if (!fm) return null;
  for (const raw of fm[1]!.split('\n')) {
    const m = /^\s*project\s*:\s*(.*?)\s*$/.exec(raw.replace(/\r$/, ''));
    if (!m) continue;
    const v = m[1]!;
    if (!v) return null;
    if (!v.startsWith('"')) return v;
    try {
      const parsed = JSON.parse(v) as unknown;
      return typeof parsed === 'string' && parsed ? parsed : null;
    } catch {
      return v.replace(/^"|"$/g, '') || null;
    }
  }
  return null;
}

function bindingOfFile(abs: string): string | null {
  try {
    return projectBindingOf(readVaultText(abs));
  } catch {
    return null;
  }
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => resolve(String(p)).replace(/\\/g, '/');
  const x = norm(a);
  const y = norm(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

export function assertExplicitProjectName(raw: string): string {
  if (/[\\/]/.test(raw)) {
    throw badInput(`项目名不能含路径分隔符: ${raw}（它是 projects/ 下的单层目录名）`);
  }
  if (raw === '.' || raw === '..' || /^\.+$/.test(raw)) {
    throw badInput(`项目名不能是 ${raw}`);
  }
  const cleaned = sanitizeName(raw);
  if (cleaned !== raw) {
    throw badInput(`项目名含非法字符: ${raw}（会被清洗成 ${cleaned}）—— 请直接给清洗后的名字，不静默改写`);
  }
  return raw;
}

function assertNameNotTaken(vault: string, name: string, projectAbs: string): void {
  const baseAbs = join(vault, 'projects', name, `Base-${name}.md`);
  let text: string;
  try {
    text = readVaultText(baseAbs);
  } catch {
    return;
  }
  const bound = projectBindingOf(text);
  if (!bound || samePath(bound, projectAbs)) return;
  throw badInput(
    `目录 projects/${name} 已被另一个项目占用（Base-${name}.md 里绑定的是 ${bound}）——` +
      ` 换一个 ${PROJECT_NAME_FLAG}，或先确认这两个路径是不是同一个项目`,
  );
}

function findBoundProjectName(vault: string, projectAbs: string): string | null {
  const root = join(vault, 'projects');
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }

  const hits: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    let text: string;
    try {
      text = readVaultText(join(root, e.name, `Base-${e.name}.md`));
    } catch {
      continue;
    }
    const bound = projectBindingOf(text);
    if (bound && samePath(bound, projectAbs)) hits.push(e.name);
  }

  if (hits.length > 1) {
    throw badInput(
      `同一个项目根被多个目录绑定: ${hits.join(', ')} —— 用 ${PROJECT_NAME_FLAG} 指定用哪一个（不自动挑）`,
    );
  }
  return hits[0] || null;
}

function projectNameOf(root: string): string {
  try {
    const pkg = JSON.parse(readVaultText(join(root, 'package.json'))) as { name?: unknown };
    if (pkg && typeof pkg.name === 'string' && pkg.name.trim()) {
      return pkg.name.trim().split('/').pop()!;
    }
  } catch {
    /* 没有 package.json 或不是合法 JSON */
  }
  for (const file of ['Cargo.toml', 'pyproject.toml']) {
    const m = readVaultText(join(root, file)).match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    if (m) return m[1]!.trim().split('/').pop()!;
  }
  return baseName(root);
}

export function resolveProjectName(
  vault: string,
  projectAbs: string,
  explicit?: string,
): { name: string; source: 'flag' | 'binding' | 'derived' } {
  const raw = pythonTrim(String(explicit ?? ''));
  if (raw) {
    const name = assertExplicitProjectName(raw);
    assertNameNotTaken(vault, name, projectAbs);
    return { name, source: 'flag' };
  }

  const bound = findBoundProjectName(vault, projectAbs);
  if (bound) return { name: bound, source: 'binding' };

  return { name: sanitizeName(projectNameOf(projectAbs)), source: 'derived' };
}

export function projectScopeOf(vault: string, project: string, explicitName?: string) {
  const projectAbs = resolve(String(project));
  if (!isDir(projectAbs)) {
    throw notFound(`项目目录不存在: ${projectAbs}（项目域扫描必须绑定一个真实存在的代码库）`);
  }
  const { name, source } = resolveProjectName(vault, projectAbs, explicitName);
  const rel = `projects/${name}`;
  return {
    projectAbs,
    projectName: name,
    nameSource: source,
    rel,
    abs: join(vault, rel),
    exists: isDir(join(vault, rel)),
  };
}

function normalizeCliItems(items: unknown[]): Array<{ link: string; sources: Array<{ file: string; line: number }> }> {
  const out: Array<{ link: string; sources: Array<{ file: string; line: number }> }> = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const obj = it as { link?: unknown; sources?: unknown };
    if (typeof obj.link !== 'string') continue;
    const rawSources: unknown = obj.sources;
    const sources: unknown[] = typeof rawSources === 'string'
      ? (rawSources ? [{ file: rawSources, line: 0 }] : [])
      : Array.isArray(rawSources) ? rawSources : [];
    out.push({
      link: obj.link,
      sources: sources.map((s: unknown) =>
        typeof s === 'string'
          ? { file: s, line: 0 }
          : {
              file: String((s as { file?: unknown })?.file || ''),
              line: Number((s as { line?: unknown })?.line || 0),
            },
      ),
    });
  }
  return out;
}

export async function scan({
  flagVault,
  out,
  project,
  projectName,
}: { flagVault?: string; out?: string; project?: string; projectName?: string } = {}) {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) {
    return {
      status: 'ok',
      configured: false,
      count: 0,
      links: [],
      hints: (await resolvePaths({ flagVault })).hints,
    };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const scope = project ? projectScopeOf(vault, project, projectName) : null;

  let via = 'builtin';
  let links: ReturnType<typeof normalizeCliItems> | null = null;
  let cliNote: string | undefined;

  if (!cliDisabled() && !scope) {
    const probe = await probeObsidianCli();
    if (probe.available) {
      const r = await runObsidianUnresolved(vault);
      if (r.ok) {
        via = 'cli';
        links = normalizeCliItems(r.items);
      } else {
        cliNote = `obsidian CLI 不可用（${r.error}）—— 已回退内置解析`;
      }
    } else {
      cliNote = probe.reason ? `未使用 obsidian CLI：${probe.reason}` : undefined;
    }
  }

  if (!links) links = scanVaultUnresolved(vault, { scanRoot: scope ? scope.rel : '' });

  if (out) {
    const target = isAbsolute(out) ? out : join(vault, out);
    await (await import('node:fs/promises')).writeFile(target, JSON.stringify(links, null, 2) + '\n', 'utf8');
  }

  const hints: string[] = [];
  if (scope && !scope.exists) {
    hints.push(
      `项目目录还没初始化: ${scope.abs} —— 先跑 ${APP_NAME} obsidian ask --project ${scope.projectAbs} ${PROJECT_NAME_FLAG} ${scope.projectName} 建根文档（把名字显式固定下来，别让推导再变一次）`,
    );
  }

  return {
    status: 'ok',
    configured: true,
    via,
    vault,
    ...(scope
      ? {
          scope: scope.rel,
          scopeExists: scope.exists,
          project: scope.projectAbs,
          projectName: scope.projectName,
          projectNameSource: scope.nameSource,
        }
      : { scope: null }),
    count: links.length,
    links,
    ...(cliNote ? { note: cliNote } : {}),
    ...(hints.length ? { hints } : {}),
    ...(out ? { out: isAbsolute(out) ? out : join(vault, out) } : {}),
  };
}

function firstHeading(vault: string, rel: string): string {
  let text: string;
  try {
    text = readVaultText(join(vault, rel));
  } catch {
    return splitExt(baseName(rel))[0];
  }
  const fm = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/.exec(text);
  if (fm) text = text.slice(fm[0].length);

  let inFence = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#\s+(.+?)\s*$/.exec(line);
    if (m) return m[1]!;
  }
  return splitExt(baseName(rel))[0];
}

export async function projects({ flagVault }: { flagVault?: string } = {}) {
  const { vault, source } = await resolveVault({ flagVault });
  if (!vault) {
    const r = await resolvePaths({ flagVault });
    return { status: 'ok', configured: false, hints: r.hints || [] };
  }

  const rootRel = 'projects';
  const rootAbs = join(vault, rootRel);
  if (!isDir(rootAbs)) {
    return {
      status: 'ok',
      configured: true,
      source,
      vault,
      root: rootRel,
      count: 0,
      projects: [],
      hints: [`还没有 ${rootRel}/ 目录 —— 项目解读首次运行时跑 ${APP_NAME} obsidian ask --project <项目根> 会创建`],
    };
  }

  const unresolvedByProject = new Map<string, number>();
  for (const link of scanVaultUnresolved(vault)) {
    const owners = new Set<string>();
    for (const s of link.sources || []) {
      const m = /^projects\/([^/]+)\//.exec(String((s && s.file) || ''));
      if (m) owners.add(m[1]!);
    }
    for (const name of owners) unresolvedByProject.set(name, (unresolvedByProject.get(name) || 0) + 1);
  }

  const all = listVaultMarkdown(vault);
  const entries = readdirSync(rootAbs, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const out = [];
  for (const e of entries) {
    const rel = `${rootRel}/${e.name}`;
    const mine = all.filter((f) => f.startsWith(`${rel}/`));
    const baseRel = `${rel}/Base-${e.name}.md`;
    const hasBase = mine.includes(baseRel);
    let updated = 0;
    const documents = mine.map((f) => {
      try {
        const st = statSync(join(vault, f));
        if (st.mtimeMs > updated) updated = st.mtimeMs;
      } catch {
        /* 文件在两次读之间被删 */
      }
      return { file: f.slice(rel.length + 1), title: firstHeading(vault, f) };
    });

    out.push({
      name: e.name,
      rel,
      docs: documents.length,
      base: hasBase ? baseRel : null,
      projectPath: hasBase ? bindingOfFile(join(vault, baseRel)) : null,
      updatedAt: updated ? formatLocalTimestamp(new Date(updated)) : null,
      unresolved: unresolvedByProject.get(e.name) || 0,
      documents,
    });
  }

  const hints: string[] = [];
  const missingBase = out.filter((p) => !p.base).map((p) => p.name);
  if (missingBase.length) {
    hints.push(
      `缺根文档 Base-<项目名>.md: ${missingBase.join(', ')} —— 建根文档的唯一入口是 ` +
        `${APP_NAME} obsidian ask --project <项目根> ${PROJECT_NAME_FLAG} ${missingBase[0]}` +
        `（不自动补，避免两处形状漂移；名字必须显式给定，否则推导出来的名字可能和已有笔记的 bklink 错位）`,
    );
  }

  return {
    status: 'ok',
    configured: true,
    source,
    vault,
    root: rootRel,
    count: out.length,
    projects: out,
    ...(hints.length ? { hints } : {}),
  };
}

export async function frontmatter({
  link,
  source,
  locate,
  project,
  spec,
  flagVault,
}: {
  link?: string;
  source?: string;
  locate?: boolean;
  project?: string;
  spec?: string;
  flagVault?: string;
} = {}) {
  const { vault, source: vaultSource } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  let projectAbs: string | undefined;
  if (project) {
    if (!isAbsolute(String(project))) {
      throw badInput(`项目根必须是绝对路径: ${project}（项目解读模式需要明确区分项目根与 vault 根）`);
    }
    projectAbs = resolve(String(project));
    if (!isDir(projectAbs)) throw notFound(`项目目录不存在: ${projectAbs}（填的是: ${project}）`);
  }

  const bklink: string[] = [];
  if (source) {
    const [stem] = splitExt(baseName(String(source)));
    if (stem) bklink.push(stem);
  }
  const located = [];
  if (locate || !source) {
    for (const s of findLinkSources(vault, String(link))) {
      const [stem] = splitExt(baseName(s.file));
      if (stem && !bklink.includes(stem)) bklink.push(stem);
      located.push(s);
    }
  }

  const specStems: string[] = [];
  const specMeta = [];
  const specKeys = new Set<string>();
  const specArg = String(spec || '').trim();
  if (specArg) {
    const r = await resolvePaths({ flagVault });
    const docs = (r.docs || []) as Array<{ key: string; rel: string; path: string; exists: boolean }>;
    for (const key of specArg.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (specKeys.has(key)) continue;
      specKeys.add(key);
      const found = docs.find((d) => d.key === key);
      if (!found) {
        const registered = docs.map((d) => d.key).join(', ') || '(无)';
        throw notFound(`规范文档未登记: ${key}（已登记: ${registered}）—— 用 ${APP_NAME} obsidian set ${OBSIDIAN_DOCS_PREFIX}${key}=<相对路径> 登记`);
      }
      if (!found.exists) {
        throw notFound(`规范文档不存在: ${found.path} —— 把规范写进这个文件，或改登记指向已有文件`);
      }
      const [stem] = splitExt(baseName(found.rel));
      if (stem && !specStems.includes(stem)) specStems.push(stem);
      specMeta.push({ key, rel: found.rel, stem });
    }
  }

  const yaml = genFrontmatterYaml({
    bklink,
    specs: specStems,
    extra: projectAbs ? { project: projectAbs } : null,
  });
  return {
    status: 'ok',
    configured: true,
    vault,
    source: vaultSource,
    link: String(link),
    filename: `${sanitizeName(String(link))}.md`,
    ...(projectAbs ? { project: projectAbs } : {}),
    bklink,
    located,
    ...(specMeta.length ? { spec: specMeta } : {}),
    yaml,
  };
}

export async function check({
  snapshot,
  snapshotBefore,
  newFile,
  link,
  flagVault,
  project,
  projectName,
}: {
  snapshot?: string;
  snapshotBefore?: string;
  newFile?: string;
  link?: string;
  flagVault?: string;
  project?: string;
  projectName?: string;
} = {}) {
  const { vault } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, passed: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const current = await scan({ flagVault, project, projectName });

  if (snapshot) {
    const target = isAbsolute(snapshot) ? snapshot : join(vault, snapshot);
    const map: Record<string, unknown> = {};
    for (const item of current.links) map[item.link] = item.sources;
    await (await import('node:fs/promises')).writeFile(target, JSON.stringify(map, null, 2) + '\n', 'utf8');
    return { status: 'ok', configured: true, mode: 'snapshot', vault, snapshot: target, count: Object.keys(map).length };
  }

  if (snapshotBefore) {
    if (!newFile) {
      throw badInput(
        `用法: ${APP_NAME} obsidian check --snapshot <文件> | --snapshot-before <文件> --new-file <相对路径> | --new-file <相对路径> [--link <红链>]`,
      );
    }
    return diffSnapshot({ vault, snapshotBefore, newFile, current });
  }

  if (newFile) {
    return {
      status: 'ok',
      configured: true,
      ...verifyNewNote({ vault, newFile, link, unresolved: current.links }),
    };
  }

  throw badInput(
    `用法: ${APP_NAME} obsidian check --snapshot <文件> | --snapshot-before <文件> --new-file <相对路径> | --new-file <相对路径> [--link <红链>]`,
  );
}

async function diffSnapshot({
  vault,
  snapshotBefore,
  newFile,
  current,
}: {
  vault: string;
  snapshotBefore: string;
  newFile: string;
  current: Awaited<ReturnType<typeof scan>>;
}) {
  const beforePath = isAbsolute(snapshotBefore) ? snapshotBefore : join(vault, snapshotBefore);
  let before: unknown;
  try {
    before = JSON.parse(await (await import('node:fs/promises')).readFile(beforePath, 'utf8')) as unknown;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err && err.code === 'ENOENT') {
      throw notFound(`快照文件不存在: ${beforePath} —— 先跑一次 ${APP_NAME} obsidian check --snapshot <文件>`);
    }
    throw badInput(`快照文件读不出来（不是合法 JSON?）: ${beforePath} —— ${err.message || e}`);
  }
  if (!before || typeof before !== 'object' || Array.isArray(before)) {
    throw badInput(`快照文件格式不对（应当是 {链接: 来源} 的对象）: ${beforePath}`);
  }

  const beforeKeys = new Set(Object.keys(before));
  const newUnresolved = current.links
    .filter((item) => !beforeKeys.has(item.link))
    .map((item) => ({ link: item.link, sources: item.sources }));

  return {
    status: 'ok',
    configured: true,
    mode: 'diff',
    vault,
    newFile: String(newFile),
    before: beforeKeys.size,
    after: current.links.length,
    passed: newUnresolved.length === 0,
    newUnresolved,
  };
}
