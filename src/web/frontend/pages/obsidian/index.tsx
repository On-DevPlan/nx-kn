// Obsidian 页：项目总览（表格 + 抽屉：详情 / 导出 / 导入 / 设置）。
//
// 三条不能改的行为约定：
// - `list === null` 是「还不知道」，必须显示 Spinner（不能渲染成「0 个项目」）。
// - 批量选择默认**空**：复选框是给「导出」用的破坏性入口。
// - 导出的两种去处是同一件事的两个目的地：给了路径 = 服务端落盘；没给 = 浏览器下载。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, client, type ObsidianConfig, type ObsidianProjects } from '../shared.js';
import { Copyable, Spinner, useToast } from '../../components/ui/index.js';
import { CliHints } from '../../components/cli-hints/index.js';

const EXPORT_TIMEOUT_MS = 120000;
const IMPORT_TIMEOUT_MS = 180000;

function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function baseName(p: string): string {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i >= 0 ? s.slice(i + 1) : s;
}

function relTime(at: string | null | undefined): string {
  if (!at) return '—';
  const t = new Date(String(at).replace(' ', 'T')).getTime();
  if (!Number.isFinite(t)) return at;
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} 天前`;
  return `${Math.round(d / 30)} 个月前`;
}

const SOURCE_LABEL: Record<string, string> = {
  flag: '--vault 参数',
  store: 'store 配置',
  env: '环境变量 NX_OBSIDIAN_VAULT',
  kb: 'kb 登记库兜底',
  cwd: '当前目录向上找 .obsidian',
};

function sourceLabel(source: string | null | undefined): string {
  if (!source) return '—';
  return SOURCE_LABEL[source] ? `${SOURCE_LABEL[source]}（${source}）` : source;
}

type Project = NonNullable<ObsidianProjects['projects']>[number];
type Stage = null | 'project' | 'export' | 'import' | 'settings';

export default function ObsidianPage() {
  const toast = useToast();
  const [cfg, setCfg] = useState<ObsidianConfig | null>(null);
  const [list, setList] = useState<ObsidianProjects | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [sortKey, setSortKey] = useState('un');
  const [sortDir, setSortDir] = useState(-1);
  const [stage, setStage] = useState<Stage>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [outPath, setOutPath] = useState('');
  const [expRes, setExpRes] = useState<string[]>([]);
  const [inPath, setInPath] = useState('');
  const [force, setForce] = useState(false);
  const [impRes, setImpRes] = useState<string[]>([]);
  const [vault, setVault] = useState('');
  const [docs, setDocs] = useState<Array<{ key: string; rel: string }>>([]);
  const [saved, setSaved] = useState<{ vault: string; docs: Array<{ key: string; rel: string }> }>({ vault: '', docs: [] });
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const [c0, l0] = await Promise.all([client.get({}), client.projects({})]);
      const c = c0 as unknown as ObsidianConfig;
      const l = l0 as unknown as ObsidianProjects;
      setCfg(c);
      setList(l);
      const names = (l.projects || []).map((p) => p.name);
      setSel((prev) => prev.filter((n) => names.includes(n)));
      const list2 = Object.entries((c.config as { docs?: Record<string, string> })?.docs || {}).map(([key, rel]) => ({ key, rel }));
      setSaved({ vault: (c.config as { vault?: string })?.vault || '', docs: list2 });
      setVault((c.config as { vault?: string })?.vault ?? '');
      setDocs(list2);
      setLoadErr('');
    } catch (e) {
      setLoadErr(String((e as { message?: string }).message || e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const projects = list?.projects || [];
  const totalDocs = projects.reduce((s, p) => s + p.docs, 0);
  const totalUn = projects.reduce((s, p) => s + (p.unresolved || 0), 0);
  const noBase = projects.filter((p) => !p.base).length;

  const rows = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      if (kw && !p.name.toLowerCase().includes(kw)) return false;
      if (filter === 'un') return (p.unresolved || 0) > 0;
      if (filter === 'nobase') return !p.base;
      if (filter === 'picked') return sel.includes(p.name);
      return true;
    });
    const val = (p: Project): string | number => {
      if (sortKey === 'name') return p.name;
      if (sortKey === 'at') return String(p.updatedAt || '');
      return Number((p as unknown as Record<string, number>)[sortKey] || 0);
    };
    return filtered.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const r = typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y);
      if (r !== 0) return r * sortDir;
      return a.name.localeCompare(b.name);
    });
  }, [projects, q, filter, sel, sortKey, sortDir]);

  const picked = projects.filter((p) => sel.includes(p.name));

  function setSort(k: string) {
    if (sortKey === k) setSortDir(-sortDir);
    else {
      setSortKey(k);
      setSortDir(k === 'name' ? 1 : -1);
    }
  }

  function close() {
    setStage(null);
    setCur(null);
    setBusy('');
  }

  async function doExport(names: string[]) {
    if (!names.length) {
      toast('先勾选要导出的项目');
      return;
    }
    setBusy('export');
    setExpRes([]);
    try {
      const target = outPath.trim();
      if (target) {
        const r = await api<{ projects: Array<{ name: string; files: number; projectPath: string | null }>; fileCount: number; fileBytes: number; bytes: number; out: string }>(
          '/api/obsidian/export',
          { method: 'POST', body: { name: names.join(','), out: target }, timeoutMs: EXPORT_TIMEOUT_MS },
        );
        setExpRes([
          `导出 ${r.projects.length} 个项目 · ${r.fileCount} 个文件 · 原文 ${fmtBytes(r.fileBytes)} → 包 ${fmtBytes(r.bytes)}`,
          `包体 ${r.out}`,
        ]);
        toast('已导出');
      } else {
        const res = await fetch('/api/obsidian/export', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: names.join(',') }),
        });
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kn-export-${Date.now()}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setExpRes([`已交给浏览器下载（${fmtBytes(blob.size)}）`]);
        toast('已下载');
      }
    } catch (e) {
      const msg = String((e as { message?: string }).message || e);
      setExpRes([`导出失败：${msg}`]);
      toast(msg);
    } finally {
      setBusy('');
    }
  }

  async function doImport(dry: boolean) {
    if (!inPath.trim()) {
      toast('填 zip 路径（或把 zip 放到可访问的位置）');
      return;
    }
    setBusy(dry ? 'dry' : 'import');
    try {
      const r = await api<Record<string, unknown>>('/api/obsidian/import', {
        method: 'POST',
        body: {
          file: inPath.trim(),
          ...(dry ? { 'dry-run': true } : {}),
          ...(force ? { force: true } : {}),
        },
        timeoutMs: IMPORT_TIMEOUT_MS,
      });
      if (dry) {
        const would = (r.wouldImport as Array<{ name: string; files: number; conflict: boolean }>) || [];
        setImpRes([
          `[预演] 目标 vault: ${r.vault}`,
          ...would.map((p) => `  [${p.name}] ${p.files} 文件${p.conflict ? ' · 已存在（需 --force）' : ''}`),
        ]);
        toast('预演完成（未写入）');
      } else {
        const imported = (r.imported as Array<{ name: string; files: number }>) || [];
        setImpRes([`已导入 ${imported.length} 个项目 → ${r.vault}`, ...imported.map((p) => `  [${p.name}] ${p.files} 文件`)]);
        toast(`已导入 ${imported.length} 个项目`);
        await load();
      }
    } catch (e) {
      const msg = String((e as { message?: string }).message || e);
      setImpRes([`${dry ? '预演' : '导入'}失败：${msg}`]);
      toast(msg);
    } finally {
      setBusy('');
    }
  }

  function sameDocs(a: Array<{ key: string; rel: string }>, b: Array<{ key: string; rel: string }>): boolean {
    if (a.length !== b.length) return false;
    const ma = new Map(a.map((d) => [d.key, d.rel]));
    return b.every((d) => ma.get(d.key) === d.rel);
  }

  const dirty = vault !== saved.vault || !sameDocs(docs, saved.docs);

  async function saveSettings() {
    const body: Record<string, string> = { vault };
    for (const d of docs) body[`docs.${d.key}`] = d.rel;
    for (const d of saved.docs) if (!docs.some((x) => x.key === d.key)) body[`docs.${d.key}`] = '';
    try {
      await api('/api/obsidian', { method: 'POST', body });
      toast('已保存（store.json）');
      await load();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    }
  }

  if (loadErr) return <div className="empty bad">接口调用失败：{loadErr}</div>;

  // vault 取值以服务端解析结果为准（store → env → kb 登记库 → cwd 上溯），
  // 不能只看 store 里存的 config.vault：兜底来源生效时 store 里本来就可能为空。
  const storedVault = (cfg?.config as { vault?: string })?.vault || '';
  const vaultAbs = cfg?.vault || storedVault;
  const configured = Boolean(cfg?.configured) && Boolean(vaultAbs);
  const curProject = cur ? projects.find((p) => p.name === cur) || null : null;

  return (
    <div className="stack" style={{ padding: 16 }}>
      <div className="card">
        <div className="colhead">
          <span>{configured ? baseName(vaultAbs) : 'Obsidian'}</span>
          <span className="tag">{projects.length} 个项目 · {totalDocs} 篇文档{totalUn ? ` · ${totalUn} 处未解析` : ''}</span>
        </div>
        <dl className="kv">
          <div className="kv-row">
            <dt>vault</dt>
            <dd className="mono nowrap">{configured ? <Copyable text={vaultAbs} /> : '（未设置）'}</dd>
          </div>
          <div className="kv-row">
            <dt>来源</dt>
            <dd className="mono">{sourceLabel(cfg?.source)}</dd>
          </div>
        </dl>

        {list === null && <div style={{ padding: 16 }}><Spinner label="读取项目…" /></div>}
        {list !== null && !configured && (
          <div className="empty">
            vault 未设置。点「设置」填绝对路径，或设环境变量 NX_OBSIDIAN_VAULT，或先在知识库页添加目录作兜底。
          </div>
        )}
        {list !== null && configured && !projects.length && (
          <div className="empty">
            还没有 <code>{list?.root}/</code> 下的项目。{((list?.hints as string[]) || []).map((h) => <div key={h}>{h}</div>)}
          </div>
        )}

        {list !== null && projects.length > 0 && (
          <>
            <div className="toolbar" style={{ padding: 12 }}>
              {[
                ['all', `全部 ${projects.length}`],
                ['un', `有未解析 ${totalUn ? projects.filter((p) => (p.unresolved || 0) > 0).length : 0}`],
                ['nobase', `缺根文档 ${noBase}`],
                ['picked', `已选 ${picked.length}`],
              ].map(([k, label]) => (
                <button key={k} className={filter === k ? 'btn small' : 'btn small ghost'} onClick={() => setFilter(String(k))}>
                  {label}
                </button>
              ))}
              <span style={{ flex: 1 }} />
              <input type="search" placeholder="按项目名筛选" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn ghost" onClick={() => { setStage('import'); setImpRes([]); }}>导入 zip…</button>
              <button className="btn" disabled={!picked.length} onClick={() => { setStage('export'); setExpRes([]); setOutPath(''); }}>
                {picked.length ? `导出所选（${picked.length}）…` : '导出所选…'}
              </button>
              <button className="btn ghost" onClick={() => setStage('settings')}>设置</button>
            </div>

            <table className="levels">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      aria-label="全选当前列表"
                      checked={rows.length > 0 && rows.every((p) => sel.includes(p.name))}
                      onChange={(e) => {
                        const shown = rows.map((p) => p.name);
                        setSel((prev) => (e.target.checked ? [...new Set([...prev, ...shown])] : prev.filter((n) => !shown.includes(n))));
                      }}
                    />
                  </th>
                  <th onClick={() => setSort('name')}>项目</th>
                  <th onClick={() => setSort('docs')}>文档</th>
                  <th onClick={() => setSort('un')}>未解析</th>
                  <th>根文档</th>
                  <th onClick={() => setSort('at')}>最近更新</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.name}>
                    <td>
                      <input
                        type="checkbox"
                        checked={sel.includes(p.name)}
                        onChange={() => setSel((prev) => (prev.includes(p.name) ? prev.filter((n) => n !== p.name) : [...prev, p.name]))}
                      />
                    </td>
                    <td><Copyable text={p.name} /></td>
                    <td>{p.docs}</td>
                    <td className={p.unresolved ? 'bad' : 'muted'}>{p.unresolved}</td>
                    <td className={p.base ? 'muted' : 'bad'}>{p.base ? '✓' : '✗ 缺'}</td>
                    <td className="muted">{relTime(p.updatedAt)}</td>
                    <td><button className="btn small ghost" onClick={() => { setCur(p.name); setStage('project'); }}>详情</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <CliHints module="obsidian" />
      </div>

      {stage && (
        <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="modal-box">
            <div className="modal-title">
              <span>
                {stage === 'project' ? `项目 ${cur}` : stage === 'export' ? '导出' : stage === 'import' ? '导入' : '设置'}
              </span>
              <button className="btn small ghost" onClick={close}>关闭</button>
            </div>
            <div className="modal-body">
              {stage === 'project' && curProject && (
                <div className="stack">
                  <dl className="kv">
                    <div className="kv-row"><dt>目录</dt><dd className="mono">{curProject.rel}</dd></div>
                    <div className="kv-row"><dt>绑定</dt><dd className="mono">{curProject.projectPath || '（未绑定）'}</dd></div>
                    <div className="kv-row"><dt>文档</dt><dd>{curProject.docs} 篇 · 未解析 {curProject.unresolved}</dd></div>
                    <div className="kv-row"><dt>根文档</dt><dd className="mono">{curProject.base || '（缺）'}</dd></div>
                  </dl>
                  <div className="colhead">文档</div>
                  {curProject.documents.map((d) => (
                    <div className="row" key={d.file}>
                      <div className="name mono">{d.file}</div>
                      <div className="desc">{d.title}</div>
                    </div>
                  ))}
                </div>
              )}

              {stage === 'export' && (
                <div className="stack">
                  <div className="muted">导出 {picked.length} 个项目。留空路径 = 交给浏览器下载。</div>
                  <input value={outPath} placeholder="输出 zip 路径（可留空）" onChange={(e) => setOutPath(e.target.value)} />
                  <div className="toolbar">
                    <button className="btn" disabled={busy === 'export'} onClick={() => doExport(picked.map((p) => p.name))}>
                      {busy === 'export' ? '导出中…' : '开始导出'}
                    </button>
                  </div>
                  {expRes.length > 0 && <pre className="snippet-box">{expRes.join('\n')}</pre>}
                </div>
              )}

              {stage === 'import' && (
                <div className="stack">
                  <div className="muted">填要导入的 zip 路径。同名项目默认拒绝，勾选覆盖才替换（替换前整目录备份）。</div>
                  <input value={inPath} placeholder="zip 路径" onChange={(e) => setInPath(e.target.value)} />
                  <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> 覆盖同名
                  </label>
                  <div className="toolbar">
                    <button className="btn ghost" disabled={!!busy} onClick={() => doImport(true)}>{busy === 'dry' ? '预演中…' : '预演'}</button>
                    <button className="btn" disabled={!!busy} onClick={() => doImport(false)}>{busy === 'import' ? '导入中…' : '导入'}</button>
                  </div>
                  {impRes.length > 0 && <pre className="snippet-box">{impRes.join('\n')}</pre>}
                </div>
              )}

              {stage === 'settings' && (
                <div className="stack">
                  <label className="muted">vault 绝对路径</label>
                  <input value={vault} placeholder="D:\\Obsidian Vault" onChange={(e) => setVault(e.target.value)} />
                  {vaultAbs && vaultAbs !== storedVault && (
                    <div className="muted">当前生效（来源 {sourceLabel(cfg?.source)}）：{vaultAbs}</div>
                  )}
                  <div className="colhead">规范文档登记表</div>
                  {docs.map((d, i) => (
                    <div className="toolbar" key={d.key}>
                      <span className="mono" style={{ width: 120 }}>{d.key}</span>
                      <input
                        style={{ flex: 1 }}
                        value={d.rel}
                        onChange={(e) => setDocs(docs.map((x, j) => (i === j ? { ...x, rel: e.target.value } : x)))}
                      />
                      <button className="btn small ghost" onClick={() => setDocs(docs.filter((_, j) => j !== i))}>删除</button>
                    </div>
                  ))}
                  <div className="toolbar">
                    <button className="btn small ghost" onClick={() => setDocs([...docs, { key: `doc${docs.length + 1}`, rel: '' }])}>加一项</button>
                  </div>
                  <div className="toolbar">
                    <button className="btn" disabled={!dirty} onClick={saveSettings}>{dirty ? '保存' : '无改动'}</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
