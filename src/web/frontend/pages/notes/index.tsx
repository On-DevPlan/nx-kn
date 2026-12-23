// 笔记编辑页：仓库选择 / 目录树 / 正文 CRUD / 附件预览 / 红链修复 / AI 触发。
//
// 三条行为约定：
// - 打开笔记时记住 sha256；保存带 expectedSha256，别人改过就拒绝（不静默覆盖）。
// - 删除默认进 vault 的 .trash（Obsidian 可撤销）；永久删除要单独确认。
// - AI 按钮只负责起子进程并把输出原样带回；提示词模板存在 settings.aiCommand。
import { useCallback, useEffect, useState } from 'react';
import { client } from '../shared.js';
import { runObsidianAiStream, type AiResult, type AiStreamEvent } from '../../api/ai-stream.js';
import { Spinner, useDialog, useToast } from '../../components/ui/index.js';
import { CliHints } from '../../components/cli-hints/index.js';

interface VaultRow {
  path: string;
  name: string;
  source: string;
  isObsidian: boolean;
  current: boolean;
}

interface VaultsResult {
  configured: boolean;
  vault: string | null;
  count: number;
  vaults: VaultRow[];
}

interface Entry {
  name: string;
  path: string;
  kind: string;
  ext: string;
  size: number | null;
  mtime: string | null;
  childCount: number | null;
}

interface TreeResult {
  vault: string;
  dir: string;
  count: number;
  entries: Entry[];
}

interface NoteResult {
  file: string;
  content: string;
  sha256: string;
  total: number;
  bytes: number;
}

interface RedLink {
  link: string;
  sources: Array<{ file: string; line: number }>;
}

interface ScanResult {
  count: number;
  links: RedLink[];
}

interface RepairTarget {
  link: string;
  source: string;
  target: string;
  created: boolean;
  reason?: string;
}

interface RepairResult {
  dryRun: boolean;
  unresolved: number;
  count: number;
  created: number;
  targets: RepairTarget[];
  skipped: RepairTarget[];
  note: string;
}

function parentOf(dir: string): string {
  const i = dir.lastIndexOf('/');
  return i < 0 ? '' : dir.slice(0, i);
}

function fmtSize(n: number | null): string {
  if (n == null) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const KIND_LABEL: Record<string, string> = { dir: '目录', note: '笔记', attachment: '附件', other: '其他' };
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp']);

export default function NotesPage() {
  const toast = useToast();
  const { dialog, node: dialogNode } = useDialog();
  const [vaults, setVaults] = useState<VaultsResult | null>(null);
  const [vault, setVault] = useState('');
  const [dir, setDir] = useState('');
  const [tree, setTree] = useState<TreeResult | null>(null);
  const [open, setOpen] = useState<NoteResult | null>(null);
  const [text, setText] = useState('');
  const [asset, setAsset] = useState<Entry | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [repairOut, setRepairOut] = useState('');
  const [aiOut, setAiOut] = useState<AiResult | null>(null);
  const [aiLog, setAiLog] = useState('');
  const [aiStartedAt, setAiStartedAt] = useState<number | null>(null);
  const [aiNow, setAiNow] = useState<number>(0);
  const [aiCmd, setAiCmd] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (busy !== 'ai') return;
    setAiNow(Date.now());
    const timer = setInterval(() => setAiNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const fail = (e: unknown): void => toast(String((e as { message?: string }).message || e));

  const loadVaults = useCallback(async () => {
    try {
      const r = (await client.vaults({})) as unknown as VaultsResult;
      setVaults(r);
      setVault(r.vault || '');
      if (r.vault) await loadTree('', r.vault);
      setErr('');
    } catch (e) {
      setErr(String((e as { message?: string }).message || e));
    }
  }, []);

  const loadTree = useCallback(async (d: string, v?: string) => {
    try {
      const r = (await client.tree({ dir: d || undefined, vault: v || undefined })) as unknown as TreeResult;
      setTree(r);
      setDir(r.dir || '');
      setErr('');
    } catch (e) {
      fail(e);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const r = (await client.settingsGet()) as unknown as { settings: Record<string, unknown> };
      setAiCmd(String(r.settings?.aiCommand || ''));
    } catch {
      setAiCmd('');
    }
  }, []);

  useEffect(() => {
    void loadVaults();
    void loadSettings();
  }, [loadVaults, loadSettings]);

  async function openNote(path: string) {
    setBusy('open');
    try {
      const r = (await client.note({ file: path, vault: vault || undefined })) as unknown as NoteResult;
      setOpen(r);
      setText(r.content);
      setAsset(null);
      setErr('');
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  function newNote() {
    void dialog({
      title: '新建笔记',
      message: `在 ${dir || '/'} 下新建一篇笔记（自动补 .md）。`,
      input: true,
      placeholder: '新笔记.md',
      okText: '创建',
    }).then(async (name) => {
      if (!name) return;
      const file = String(name).endsWith('.md') ? String(name) : `${name}.md`;
      const path = dir ? `${dir}/${file}` : file;
      setBusy('new');
      try {
        // 与核心 formatLocalTimestamp / fr 端一致：creatime 用本地时间，不用 UTC
        const d = new Date();
        const p = (n: number): string => String(n).padStart(2, '0');
        const now = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
        const yaml = `---\ncreatime: ${now}\ntags: []\nbklink: []\n---\n\n# ${file.replace(/\.md$/i, '')}\n`;
        const r = (await client.write({ file: path, content: yaml, vault: vault || undefined })) as unknown as NoteResult;
        toast(`已创建 ${path}`);
        setOpen(r);
        setText(yaml);
        setAsset(null);
        await loadTree(dir);
      } catch (e) {
        fail(e);
      } finally {
        setBusy('');
      }
    });
  }

  async function saveNote() {
    if (!open) return;
    setBusy('save');
    try {
      const r = (await client.write({
        file: open.file,
        content: text,
        expectedSha256: open.sha256,
        vault: vault || undefined,
      })) as unknown as NoteResult;
      setOpen(r);
      toast(`已保存 ${open.file}`);
      await loadTree(parentOf(open.file));
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  function renameNote() {
    if (!open) return;
    void dialog({
      title: '重命名 / 移动',
      message: '填新的相对路径（含 .md）。改名不会自动修复其它笔记里的双链。',
      input: true,
      placeholder: open.file,
      okText: '移动',
    }).then(async (to) => {
      if (!to || String(to) === open.file) return;
      setBusy('move');
      try {
        await client.move({ from: open.file, to: String(to), vault: vault || undefined });
        toast(`已移动到 ${to}`);
        await loadTree(dir);
        await openNote(String(to));
      } catch (e) {
        fail(e);
      } finally {
        setBusy('');
      }
    });
  }

  async function deleteNote(purge: boolean) {
    if (!open) return;
    const ok = await dialog({
      title: purge ? '永久删除' : '删除笔记',
      message: purge
        ? `永久删除 ${open.file}，不进 .trash、不可撤销。`
        : `把 ${open.file} 移入 .trash？Obsidian 里可撤销。`,
      okText: purge ? '永久删除' : '移入回收站',
      danger: true,
    });
    if (!ok) return;
    setBusy('delete');
    try {
      await client.delete({ path: open.file, purge, vault: vault || undefined });
      toast(purge ? `已永久删除: ${open.file}` : `已移入回收站: ${open.file}`);
      setOpen(null);
      setText('');
      await loadTree(dir);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  /** 目录 / 附件（以及列表里的任意一条）都能从列表直接移动、删除。 */
  function moveEntry(path: string) {
    void dialog({
      title: '重命名 / 移动',
      message: '填新的相对路径（含扩展名）。改名不会自动修复其它笔记里的双链。',
      input: true,
      placeholder: path,
      okText: '移动',
    }).then(async (to) => {
      if (!to || String(to) === path) return;
      setBusy('move');
      try {
        await client.move({ from: path, to: String(to), vault: vault || undefined });
        toast(`已移动到 ${to}`);
        if (open && (open.file === path || open.file.startsWith(`${path}/`))) {
          await openNote(open.file === path ? String(to) : `${to}${open.file.slice(path.length)}`);
        }
        if (asset && (asset.path === path || asset.path.startsWith(`${path}/`))) setAsset(null);
        await loadTree(dir);
      } catch (e) {
        fail(e);
      } finally {
        setBusy('');
      }
    });
  }

  async function deleteEntry(path: string) {
    const ok = await dialog({
      title: '删除',
      message: `把 ${path} 移入 .trash？Obsidian 里可撤销。`,
      okText: '移入回收站',
      danger: true,
    });
    if (!ok) return;
    setBusy('delete');
    try {
      await client.delete({ path, purge: false, vault: vault || undefined });
      toast(`已移入回收站: ${path}`);
      if (open && (open.file === path || open.file.startsWith(`${path}/`))) {
        setOpen(null);
        setText('');
      }
      if (asset && (asset.path === path || asset.path.startsWith(`${path}/`))) setAsset(null);
      await loadTree(dir);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  async function newFolder() {
    const name = (await dialog({
      title: '新建目录',
      message: `在 ${dir || '/'} 下新建目录。`,
      input: true,
      placeholder: '新目录',
      okText: '创建',
    })) as string | null;
    if (!name) return;
    const path = dir ? `${dir}/${name}` : String(name);
    setBusy('mkdir');
    try {
      await client.mkdir({ dir: path, vault: vault || undefined });
      toast(`已创建目录 ${path}`);
      await loadTree(dir);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  async function scanLinks() {
    setBusy('scan');
    try {
      const r = (await client.scan({ vault: vault || undefined })) as unknown as ScanResult;
      setScan(r);
      toast(r.count ? `发现 ${r.count} 个未解析双链` : '没有未解析双链');
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  async function repairLinks(link?: string, dryRun?: boolean) {
    setBusy(dryRun ? 'dry' : 'repair');
    try {
      const r = (await client.repair({
        ...(link ? { link } : {}),
        ...(dryRun ? { 'dry-run': true } : {}),
        vault: vault || undefined,
      })) as unknown as RepairResult;
      const lines = [
        `${r.dryRun ? '预演' : '修复'}：未解析 ${r.unresolved} · 目标 ${r.count} · 已建 ${r.created}`,
        ...r.targets.map((t) => `  ${t.created || r.dryRun ? '+' : '='} ${t.source} → ${t.target}`),
        ...r.skipped.map((t) => `  - ${t.target}（${t.reason || '已存在'}）`),
        '',
        r.note,
      ];
      setRepairOut(lines.join('\n'));
      toast(r.dryRun ? '预演完成（未写盘）' : `已创建 ${r.created} 篇目标笔记`);
      if (!r.dryRun) {
        await loadTree(dir);
        await scanLinks();
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  async function runAi() {
    setBusy('ai');
    setAiOut(null);
    setAiLog('');
    setAiStartedAt(Date.now());
    try {
      const r = await runObsidianAiStream(
        { ...(open ? { file: open.file } : {}), vault: vault || undefined },
        (ev: AiStreamEvent) => {
          if (ev.type === 'start') setAiLog(`$ ${ev.command || ''}\n`);
          else if (ev.type === 'stdout' || ev.type === 'stderr') setAiLog((s) => s + (ev.text || ''));
          else if (ev.type === 'error') setAiLog((s) => `${s}${s ? '\n' : ''}[错误] ${ev.error || ''}\n`);
          else if (ev.type === 'done' && ev.result) setAiOut(ev.result);
        },
      );
      setAiOut(r);
      toast(r.ok ? 'AI 命令执行完成' : `AI 命令失败（退出码 ${r.exitCode}）`);
      await loadTree(dir);
      await scanLinks();
    } catch (e) {
      fail(e);
      setAiLog((s) => `${s}${s ? '\n' : ''}[错误] ${String((e as { message?: string }).message || e)}`);
    } finally {
      setBusy('');
      setAiStartedAt(null);
    }
  }

  async function saveAiCmd() {
    try {
      await client.settingsSet({ aiCommand: aiCmd });
      toast(aiCmd.trim() ? 'AI 命令已保存' : 'AI 命令已清空');
    } catch (e) {
      fail(e);
    }
  }

  if (err && !vaults) return <div className="empty bad">接口调用失败：{err}</div>;

  const current = tree?.entries || [];
  const dirty = !!open && text !== open.content;
  const assetUrl = asset
    ? `/api/obsidian/asset?file=${encodeURIComponent(asset.path)}${vault ? `&vault=${encodeURIComponent(vault)}` : ''}`
    : '';

  return (
    <div className="stack" style={{ padding: 16 }}>
      {dialogNode}
      <div className="card">
        <div className="colhead">
          <span>笔记</span>
          {vaults === null ? <Spinner /> : <span className="tag">{vaults.count} 个仓库</span>}
        </div>
        <div className="toolbar" style={{ padding: 12 }}>
          <select
            value={vault}
            onChange={(e) => {
              setVault(e.target.value);
              setOpen(null);
              setText('');
              // 换库后上一库的扫描 / 修复 / AI 结果不再对应本库，清掉避免误读
              setScan(null);
              setRepairOut('');
              setAiOut(null);
              setAiLog('');
              void loadTree('', e.target.value);
            }}
          >
            {(vaults?.vaults || []).map((v) => (
              <option key={v.path} value={v.path}>
                {v.name}{v.isObsidian ? ' · Obsidian' : ''}（{v.source}）
              </option>
            ))}
          </select>
          <span className="mono muted nowrap" style={{ flex: 1 }}>{vault || '（未设置 vault）'}</span>
          <button className="btn small ghost" disabled={!vault} onClick={() => void loadTree(dir)}>刷新</button>
          <button className="btn small ghost" disabled={!!busy} onClick={scanLinks}>
            {busy === 'scan' ? '扫描中…' : '扫描红链'}
          </button>
          <button className="btn small" disabled={!!busy || !vault} onClick={runAi}>
            {busy === 'ai' ? 'AI 运行中…' : 'AI 修复红链'}
          </button>
        </div>
        <div className="toolbar" style={{ padding: '0 12px 12px' }}>
          <span className="muted">AI 命令</span>
          <input
            style={{ flex: 1, minWidth: 240 }}
            value={aiCmd}
            placeholder={'claude -p {prompt} / ["claude.exe","-p","{prompt}"]'}
            onChange={(e) => setAiCmd(e.target.value)}
          />
          <button className="btn small ghost" onClick={saveAiCmd}>保存命令</button>
          {aiCmd.trim() && !aiCmd.includes('{prompt}') && (
            <span
              className="muted nowrap"
              title="命令模板没有 {prompt} 占位：提示词会追加到命令末尾；若命令只认第一个位置参数（如 claude -p &quot;已有提示词&quot;），追加的提示词会被忽略，建议改成 claude -p {prompt}"
            >
              未含 {'{prompt}'} 占位
            </span>
          )}
          <span className="muted nowrap" title="单次 AI 命令的超时上限（服务端默认 20 分钟）">超时 20 分钟</span>
        </div>
      </div>

      <div className="notes-grid">
        <div className="card">
          <div className="colhead">
            <span className="mono nowrap" title={dir || '/'}>/{dir || ''}</span>
            <div className="acts">
              <button className="btn small ghost" disabled={!dir} onClick={() => void loadTree(parentOf(dir))}>上级</button>
              <button className="btn small ghost" disabled={!!busy || !vault} onClick={newFolder}>新建目录</button>
              <button className="btn small" disabled={!!busy || !vault} onClick={newNote}>新建笔记</button>
            </div>
          </div>
          {tree === null && <div style={{ padding: 16 }}><Spinner label="读取目录…" /></div>}
          {tree !== null && !current.length && <div className="empty">空目录 —— 新建一篇笔记开始</div>}
          <div className="note-list">
            {current.map((e) => (
              <div className="row" key={e.path}>
                <div className="name mono" title={e.path}>
                  {e.kind === 'dir' ? '📁' : e.kind === 'note' ? '📄' : e.kind === 'attachment' ? '📎' : '·'} {e.name}
                </div>
                <div className="desc">
                  {e.kind === 'dir' ? `${e.childCount ?? '?'} 项` : `${KIND_LABEL[e.kind] || e.kind} · ${fmtSize(e.size)}`}
                </div>
                <div className="acts">
                  {e.kind === 'dir' ? (
                    <button className="btn small ghost" onClick={() => void loadTree(e.path)}>进入</button>
                  ) : e.kind === 'note' ? (
                    <button className="btn small ghost" onClick={() => void openNote(e.path)}>编辑</button>
                  ) : (
                    <button className="btn small ghost" onClick={() => { setAsset(e); setOpen(null); }}>预览</button>
                  )}
                  <button className="btn small ghost" disabled={!!busy} onClick={() => moveEntry(e.path)}>移动</button>
                  <button className="btn small ghost" disabled={!!busy} onClick={() => void deleteEntry(e.path)}>删除</button>
                </div>
              </div>
            ))}
          </div>
          <CliHints module="obsidian" />
        </div>

        <div className="card">
          <div className="colhead">
            <span className="mono nowrap">{open ? open.file : asset ? asset.name : '未选择'}</span>
            {open ? (
              <div className="acts">
                {dirty ? <span className="tag">未保存</span> : <span className="tag">已同步</span>}
                <button className="btn small" disabled={!!busy} onClick={saveNote}>{busy === 'save' ? '保存中…' : '保存'}</button>
                <button className="btn small ghost" disabled={!!busy} onClick={renameNote}>重命名</button>
                <button className="btn small ghost" disabled={!!busy} onClick={() => void deleteNote(false)}>删除</button>
                <button className="btn small ghost" disabled={!!busy} onClick={() => void deleteNote(true)}>永久删除</button>
              </div>
            ) : null}
          </div>
          {open && (
            <textarea
              className="note-editor"
              value={text}
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  void saveNote();
                }
              }}
            />
          )}
          {!open && asset && (
            <div className="asset-preview" style={{ padding: 12 }}>
              {IMAGE_EXT.has(asset.ext) ? (
                <img src={assetUrl} alt={asset.name} />
              ) : (
                <a href={assetUrl} download={asset.name}>{`下载 ${asset.name}（${fmtSize(asset.size)}）`}</a>
              )}
              <div className="muted mono" style={{ marginTop: 8 }}>{asset.path}</div>
            </div>
          )}
          {!open && !asset && (
            <div className="empty">{vault ? '从左侧选一篇笔记开始编辑，或新建一篇' : '先选择 vault'}</div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="colhead">
          <span>未解析双链（RPress 文件夹语法）</span>
          {scan ? <span className="tag">{scan.count} 个</span> : null}
        </div>
        <div className="toolbar" style={{ padding: 12 }}>
          <button className="btn ghost" disabled={!!busy || !vault} onClick={() => repairLinks(undefined, true)}>
            {busy === 'dry' ? '预演中…' : '预演全部'}
          </button>
          <button className="btn" disabled={!!busy || !vault} onClick={() => repairLinks()}>
            {busy === 'repair' ? '修复中…' : '修复全部'}
          </button>
          <span className="muted">出处 A 文档 → 建 A/ 目录 → 写 A/&lt;链接&gt;.md</span>
        </div>
        {scan && !scan.count && <div className="empty">没有未解析双链</div>}
        {scan?.links.map((l) => (
          <div className="row" key={l.link}>
            <div className="name mono">[[{l.link}]]</div>
            <div className="desc">{l.sources.map((s) => `${s.file}:${s.line}`).join('，')}</div>
            <div className="acts">
              <button className="btn small ghost" disabled={!!busy} onClick={() => repairLinks(l.link)}>修复</button>
            </div>
          </div>
        ))}
        {repairOut && <pre className="snippet-box" style={{ margin: 12 }}>{repairOut}</pre>}
      </div>

      {(aiOut || aiLog) && (
        <div className="card">
          <div className="colhead">
            <span>AI 输出{aiOut ? '' : busy === 'ai' ? '（执行中…）' : '（未完成）'}</span>
            {aiOut ? (
              <span className="tag">{aiOut.ok ? '成功' : '失败'} · 退出码 {aiOut.exitCode} · {(aiOut.elapsedMs / 1000).toFixed(1)}s</span>
            ) : (
              <span className="tag">
                {busy === 'ai' && aiStartedAt
                  ? `已运行 ${Math.max(0, Math.floor((aiNow - aiStartedAt) / 1000))}s`
                  : '无结果'}
              </span>
            )}
          </div>
          <pre className="snippet-box" style={{ margin: 12 }}>
            {aiOut
              ? [`$ ${aiOut.command}`, aiOut.warning ? `[警告] ${aiOut.warning}` : '', aiOut.stdout, aiOut.stderr, aiOut.error]
                  .filter(Boolean)
                  .join('\n')
              : aiLog || '等待输出…'}
          </pre>
        </div>
      )}
    </div>
  );
}
