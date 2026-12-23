// kb 域：add / remove / list / index / status / query 的具体实现（依赖 core 与同域 service）。
import { basename, resolve } from 'node:path';
import { badInput, notFound } from '../../core/errors/index.js';
import { mutateStore, standbyVaults } from '../../core/store.js';
import {
  APP_NAME,
  VAULT_EXCLUDES,
  defaultEmbeddingFromEnv,
} from '../../core/paths.js';
import {
  assertZgOk,
  hasIndex,
  indexDirOf,
  parseIndexSummary,
  parseQuery,
  probe,
  runZg,
  type ZgStatus,
} from '../../core/zg.js';
import { fallbackQuery } from '../../core/fallback-search.js';
import {
  indexStatus,
  inspect,
  listRows,
  resolveVaults,
  standbyNote,
  storedVaults,
  type VaultRow,
} from './base.js';

async function assertDir(p: string, label = '知识库目录'): Promise<string> {
  let st;
  try {
    st = await (await import('node:fs/promises')).stat(p);
  } catch {
    throw notFound(`${label}不存在: ${p}`);
  }
  if (!st.isDirectory()) throw badInput(`${label}不是目录: ${p}`);
  return p;
}

export async function add({ path, model }: { path?: string; model?: string } = {}) {
  if (!path) throw badInput(`用法: ${APP_NAME} kb add <vault路径> [--model <模型>]`);
  const dir = await assertDir(resolve(String(path)));
  const want = model ? String(model) : null;

  const before = await storedVaults();
  const already = before.some((v) => resolve(String(v.path)) === dir);

  await mutateStore((store) => {
    const rec = store.kb.vaults.find((v) => resolve(String(v.path)) === dir);
    if (!rec) {
      store.kb.vaults.push({
        path: dir,
        name: basename(dir),
        model: want,
        addedAt: new Date().toISOString(),
        origin: 'user',
      });
    } else {
      rec.origin = 'user';
      if (want) rec.model = want;
    }
    return store.kb.vaults;
  });

  const info = await inspect(dir);
  const idx = hasIndex(dir) ? await indexStatus(dir) : null;
  return {
    status: 'ok',
    ...info,
    index: idx,
    model: (idx && idx.embedding && idx.embedding.model) || null,
    plannedModel:
      want ||
      (await storedVaults()).find((v) => resolve(String(v.path)) === dir)?.model ||
      null,
    added: !already,
    count: (await storedVaults()).length,
    vaults: await listRows(),
    note: info.obsidian
      ? '已识别为 Obsidian vault（含 .obsidian/）'
      : '未发现 .obsidian/ 目录：不是 Obsidian vault 也能索引，但排除规则只按默认名单走',
  };
}

export async function remove({ path }: { path?: string } = {}) {
  if (!path) throw badInput(`用法: ${APP_NAME} kb remove <vault路径>`);
  const dir = resolve(String(path));
  const before = await storedVaults();
  const hit = before.find((v) => resolve(String(v.path)) === dir);
  if (!hit) throw notFound(`这个目录不在知识库列表里: ${dir}`);

  await mutateStore((store) => {
    store.kb.vaults = store.kb.vaults.filter((v) => resolve(String(v.path)) !== dir);
    return store.kb.vaults;
  });

  return {
    status: 'ok',
    removed: dir,
    count: (await storedVaults()).length,
    vaults: await listRows(),
    note: hasIndex(dir)
      ? `索引仍留在 ${indexDirOf(dir)}（nx-kn 不代删；要清掉跑 zg index ${dir} --drop）`
      : undefined,
  };
}

export async function list() {
  const vaults = await listRows();
  return { status: 'ok', count: vaults.length, vaults };
}

function fileSelectionArgs(types?: readonly string[]): string[] {
  const list = (types && types.length ? types : ['md']).map((t) => String(t).trim()).filter(Boolean);
  const args: string[] = [];
  for (const t of list) args.push('-t', t);
  for (const ex of VAULT_EXCLUDES) args.push('-g', `!${ex}/**`);
  return args;
}

function formatCommand(args: readonly string[]): string {
  return ['zg', ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' ');
}

export function resolveEmbeddingModel({
  explicit,
  current,
  recorded,
}: { explicit?: string | null; current?: string | null; recorded?: string | null } = {}): string {
  return explicit || current || recorded || defaultEmbeddingFromEnv();
}

async function indexOne(
  v: VaultRow,
  { rebuild, model, types }: { rebuild?: boolean; model?: string; types?: string[] },
) {
  const dir = v.path;
  const before = hasIndex(dir) ? await indexStatus(dir) : null;
  const current = (before && before.embedding && before.embedding.model) || null;
  const explicit = model ? String(model) : null;
  const want = resolveEmbeddingModel({ explicit, current, recorded: v.model });

  const args = ['index', dir, '--mode', 'direct', ...fileSelectionArgs(types)];

  if (!before || rebuild) {
    args.push('--embedding', want);
  } else if (explicit && current && explicit !== current) {
    throw badInput(
      `库 ${dir} 换模型（${current} → ${explicit}）必须叠加 --rebuild：已建索引锁定旧模型维度，普通 index 不能混用`,
    );
  }
  if (rebuild) args.push('--rebuild');

  const r = await runZg(args, { cwd: dir, timeoutMs: 600_000 });
  assertZgOk(r, `建立索引（${dir}）`);

  const after = await indexStatus(dir);
  const usedModel = (after && after.embedding && after.embedding.model) || want;
  if (usedModel) {
    await mutateStore((store) => {
      const rec = store.kb.vaults.find((x) => resolve(String(x.path)) === dir);
      if (rec) rec.model = usedModel;
      return store.kb.vaults;
    });
  }

  return {
    ...(await inspect(dir)),
    path: dir,
    name: v.name || basename(dir),
    mode: rebuild ? 'rebuild' : 'incremental',
    rebuild: !!rebuild,
    model: usedModel,
    elapsedMs: r.elapsedMs,
    command: formatCommand(args),
    summary: r.stdout.trim().split('\n').slice(-12).join('\n'),
    changes: parseIndexSummary(r.stdout),
    index: after,
  };
}

export async function index({
  root,
  rebuild = false,
  model,
  types,
}: { root?: string; rebuild?: boolean; model?: string; types?: string[] } = {}) {
  const { vaults, standby } = await resolveVaults({ root });

  const zg = await probe();
  if (!zg.installed) {
    throw new Error(
      `zg 不可用：请先安装召回引擎（npm install -g @zvec/zvec-grep），或用 --engine fallback（内置关键词召回）${zg.error ? ' —— ' + zg.error : ''}`,
    );
  }

  const targets = vaults.filter((v) => !v.missing);
  const missing = vaults.filter((v) => v.missing).map((v) => v.path);
  if (!targets.length) {
    throw notFound(
      missing.length
        ? `知识库目录都不存在，无法建索引：${missing.join('、')}`
        : `没有可建索引的库 —— ${standby.length} 个登记库都是抓取产物、与其源库内容重叠，默认不参与检索`,
    );
  }

  const results = [];
  for (const v of targets) {
    results.push(await indexOne(v, { rebuild, model, types }));
  }

  return {
    status: 'ok',
    rebuild: !!rebuild,
    mode: rebuild ? 'rebuild' : 'incremental',
    count: results.length,
    missing,
    standby: standby.map((v) => ({
      path: v.path,
      name: v.name,
      because: v.standbyBecause,
      note: standbyNote(v),
    })),
    results,
    elapsedMs: results.reduce((n, r) => n + (r.elapsedMs || 0), 0),
  };
}

function vaultHint({
  zgInstalled,
  info,
  idx,
}: { zgInstalled: boolean; info: { indexed: boolean }; idx: ZgStatus | null }): string | undefined {
  if (!zgInstalled) return 'zg 不可用（可选引擎）：query 会用内置关键词召回；要语义检索可装 npm install -g @zvec/zvec-grep';
  if (!info.indexed) return `还没有索引：跑 ${APP_NAME} index`;
  if (idx && idx.stale) {
    return `索引待更新（新增 ${idx.changes?.added ?? '?'} / 改动 ${idx.changes?.modified ?? '?'} 篇）——跑 ${APP_NAME} index`;
  }
  return undefined;
}

export async function status({ root }: { root?: string } = {}) {
  const zg = await probe();

  let vaults: VaultRow[] = [];
  let standby: VaultRow[] = [];
  let resolveError: string | null = null;
  try {
    const r = await resolveVaults({ root });
    vaults = r.vaults;
    standby = r.standby;
  } catch (err) {
    resolveError = String((err as { message?: string })?.message || err);
  }

  if (!vaults.length && !standby.length) {
    return {
      status: 'ok',
      zg,
      vaults: [],
      configured: false,
      indexed: false,
      defaultModel: defaultEmbeddingFromEnv(),
      hint: resolveError,
    };
  }

  const rows = await Promise.all(
    [...vaults, ...standby].map(async (v) => {
      const sup = v.standby
        ? { standby: true, standbyBecause: v.standbyBecause, standbyNote: standbyNote(v) }
        : { standby: false };
      if (v.missing) {
        return { ...v, ...sup, indexed: false, notes: null, obsidian: false, hint: `目录不存在: ${v.path}` };
      }
      const info = await inspect(v.path);
      const idx = zg.installed && hasIndex(v.path) ? await indexStatus(v.path) : null;
      return {
        ...info,
        ...sup,
        path: v.path,
        name: v.name || basename(v.path),
        missing: false,
        model: (idx && idx.embedding && idx.embedding.model) || null,
        index: idx,
        hint: v.standby ? standbyNote(v) : vaultHint({ zgInstalled: zg.installed, info, idx }),
      };
    }),
  );

  const active = rows.filter((r) => !r.standby);
  const standbyRows = rows.filter((r) => r.standby);
  const indexed = active.filter((r) => r.indexed).length;
  const stale = active.filter((r) => r.index && r.index.stale).length;
  return {
    status: 'ok',
    zg,
    configured: true,
    count: rows.length,
    vaults: rows,
    suppressed: standbyRows.map((r) => ({ path: r.path, name: r.name, because: r.standbyBecause })),
    defaultModel: defaultEmbeddingFromEnv(),
    totals: {
      vaults: active.length,
      standby: standbyRows.length,
      indexed,
      stale,
      missing: rows.filter((r) => r.missing).length,
      notes: active.reduce((n, r) => n + (r.notes || 0), 0),
      standbyNotes: standbyRows.reduce((n, r) => n + (r.notes || 0), 0),
    },
    indexed: indexed > 0,
    hint: !zg.installed
      ? 'zg 不可用（可选引擎）：query 走内置关键词召回；要语义检索可装 npm install -g @zvec/zvec-grep'
      : indexed === 0
        ? `还没有任何索引：跑 ${APP_NAME} index`
        : undefined,
  };
}

export function attributionHeader(vaults: Array<{ path: string; name?: string }>, fallback = false): string {
  const lines = [fallback ? '[nx-kn 知识库召回 · 内置关键词]' : '[nx-kn 知识库召回]'];
  if (vaults.length === 1) {
    lines.push(`知识库根: ${vaults[0]!.path}`);
  } else {
    lines.push(`知识库（${vaults.length} 个）:`);
    for (const v of vaults) lines.push(`  [${v.name}] ${v.path}`);
  }
  lines.push('命中路径是**所属库内**的相对路径；读全文拼 <该库的根>/<相对路径>');
  lines.push('');
  return lines.join('\n');
}

async function queryOne(
  v: VaultRow,
  { text, limit, preview }: { text: string; limit: number; preview: string },
) {
  const dir = v.path;
  const r = await runZg(
    ['query', text, '--mode', 'direct', '--fuse', '--trace', '--limit', String(limit), '--preview', preview],
    { cwd: dir, timeoutMs: 120_000 },
  );
  if (!r.ok) {
    const detail = (r.stderr || r.stdout || r.error || '').trim().split('\n').slice(0, 4).join('\n');
    return { vault: v, ok: false, error: detail || `zg 退出码 ${r.code}`, hits: [], groups: [], notes: [], elapsedMs: 0 };
  }
  const parsed = parseQuery(r.stdout);
  return {
    vault: v,
    ok: true,
    elapsedMs: r.elapsedMs,
    hits: parsed.hits,
    groups: parsed.groups,
    notes: parsed.notes,
  };
}

export async function query({
  q,
  root,
  limit = 7,
  preview = 'short',
  engine,
}: {
  q?: string;
  root?: string;
  limit?: number;
  preview?: string;
  engine?: string;
} = {}) {
  const text = String(q ?? '').trim();
  if (!text) throw badInput(`用法: ${APP_NAME} query <问句> —— 查询不能为空`);
  if (engine !== undefined && engine !== null && engine !== '' && !['zg', 'fallback', 'auto'].includes(String(engine))) {
    throw badInput(`--engine 只能是 zg | fallback | auto，收到: ${engine}`);
  }

  const { vaults, standby } = await resolveVaults({ root });
  const zg = await probe();
  const useFallback = engine === 'fallback' || (engine !== 'zg' && !zg.installed);
  const usable = useFallback
    ? vaults.filter((v) => !v.missing)
    : vaults.filter((v) => !v.missing && hasIndex(v.path));

  // zg 模式下没有索引 = 业务结果（不是错误）；fallback 模式直接在 md 里搜。
  if (!usable.length && !useFallback) {
    return {
      status: 'ok',
      needIndex: true,
      vaults: vaults.map((v) => ({ path: v.path, name: v.name, missing: v.missing })),
      suppressed: standby.map((v) => ({ path: v.path, name: v.name, because: v.standbyBecause })),
      hint: `知识库还没有索引——先跑 ${APP_NAME} index`,
    };
  }

  const merged: Array<Record<string, unknown> & { score: number | null; vault: string; n: number }> = [];
  let notes: string[] = [];
  const groups: unknown[] = [];
  let elapsedMs = 0;
  let dropped: Array<{ vault: VaultRow; error: string }> = [];

  if (useFallback) {
    const order = usable.map((v) => v.path);
    const per = usable.map((v) => ({
      vault: v,
      ok: true,
      ...fallbackQuery({ dir: v.path, text, limit: Math.max(limit, 1), preview }),
    }));
    for (const r of per) {
      for (const h of r.hits) {
        merged.push({ ...h, vault: r.vault.path, vaultName: r.vault.name });
      }
    }
    // fallback 的 score 是「命中词覆盖率」，按它降序；同分按库登记顺序，再按 n
    merged.sort((a, b) => {
      const sa = a.score ?? Number.NEGATIVE_INFINITY;
      const sb = b.score ?? Number.NEGATIVE_INFINITY;
      if (sa !== sb) return sb - sa;
      const va = order.indexOf(a.vault);
      const vb = order.indexOf(b.vault);
      if (va !== vb) return va - vb;
      return a.n - b.n;
    });
    elapsedMs = Math.max(0, ...per.map((r) => r.elapsedMs || 0));
  } else {
    const order = usable.map((v) => v.path);
    const per = await Promise.all(
      usable.map((v) => queryOne(v, { text, limit: Math.max(limit, 1), preview })),
    );
    for (const r of per) {
      for (const h of r.hits) {
        merged.push({ ...h, vault: r.vault.path, vaultName: r.vault.name });
      }
      notes.push(...r.notes);
      groups.push(...r.groups);
    }
    merged.sort((a, b) => {
      const sa = a.score ?? Number.NEGATIVE_INFINITY;
      const sb = b.score ?? Number.NEGATIVE_INFINITY;
      if (sa !== sb) return sb - sa;
      const va = order.indexOf(a.vault);
      const vb = order.indexOf(b.vault);
      if (va !== vb) return va - vb;
      return a.n - b.n;
    });
    elapsedMs = Math.max(0, ...per.map((r) => r.elapsedMs || 0));
    dropped = per.filter((r) => !r.ok).map((r) => ({ vault: r.vault, error: r.error || '召回失败' }));
    notes = [...new Set(notes)];
  }

  const hits = merged.slice(0, limit).map((h, i) => ({ ...h, n: i + 1 }));

  return {
    status: 'ok',
    engine: useFallback ? 'fallback' : 'zg',
    query: text,
    limit,
    preview,
    vaults: vaults.map((v) => ({ path: v.path, name: v.name, missing: v.missing })),
    searched: usable.map((v) => ({ path: v.path, name: v.name })),
    elapsedMs,
    hits,
    totalHits: merged.length,
    groups,
    notes,
    skipped: [
      ...standby.map((v) => ({ path: v.path, name: v.name, reason: standbyNote(v), standby: true })),
      ...vaults.filter((v) => v.missing).map((v) => ({ path: v.path, name: v.name, reason: '目录不存在' })),
      ...dropped.map((r) => ({ path: r.vault.path, name: r.vault.name, reason: r.error })),
    ],
    header: attributionHeader(usable, useFallback),
  };
}

export { standbyVaults };
