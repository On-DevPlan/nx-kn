// 知识库管理页：知识库状态 / 增删 / 索引 / 守护。
// 点开才挂载、才发请求（逐库起 zg 子进程很贵，不该让别的页面买单）。
import { useCallback, useEffect, useState } from 'react';
import { client, type KbStatusResult } from '../shared.js';
import { Copyable, Spinner, useDialog, useToast } from '../../components/ui/index.js';
import { useStore } from '../../store.js';
import { CliHints } from '../../components/cli-hints/index.js';

type Vault = NonNullable<KbStatusResult['vaults']>[number];

function notesText(v: Vault): string {
  const skipped: string[] = [];
  const s = (v as { notesSkipped?: { empty?: number; nestedRepos?: number } }).notesSkipped;
  if (s?.nestedRepos) skipped.push(`${s.nestedRepos} 个克隆仓库`);
  if (s?.empty) skipped.push(`${s.empty} 篇空文件`);
  return `${v.notes ?? '?'} 篇 md` + (skipped.length ? `（另有 ${skipped.join('、')}，zg 默认不收）` : '');
}

export default function PipelinePage() {
  const toast = useToast();
  const { boot } = useStore();
  const { dialog, node: dialogNode } = useDialog();

  const [st, setSt] = useState<KbStatusResult | null>(null);
  const [w, setW] = useState<Awaited<ReturnType<typeof client.watchStatus>> | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSt((await client.status({})) as unknown as KbStatusResult);
      setErr('');
    } catch (e) {
      setErr(String((e as { message?: string }).message || e));
    }
  }, []);

  const refreshWatch = useCallback(async () => {
    try {
      setW((await client.watchStatus()) as never);
    } catch {
      setW(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshWatch();
  }, [refresh, refreshWatch]);

  useEffect(() => {
    if (!w?.running) return undefined;
    const id = setInterval(() => void refreshWatch(), 3000);
    return () => clearInterval(id);
  }, [w?.running, refreshWatch]);

  async function addVault() {
    const r = (await dialog({
      title: '添加知识库目录',
      message: '填入 Obsidian vault 的绝对路径。可以添加多个，检索时会把结果合并成一张列表。',
      input: true,
      placeholder: 'D:\\Notes\\MyVault',
      okText: '添加',
    })) as string | null;
    if (!r) return;
    setBusy('add');
    try {
      const out = await client.add({ path: r });
      toast(out.added ? `已添加（共 ${out.count} 个库）` : '这个目录已在列表中');
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  async function removeVault(path: string, name: string) {
    const ok = await dialog({
      title: '移除知识库目录',
      message: `把 [${name}] 从列表移除？只解除登记，不删磁盘上的索引。`,
      okText: '移除',
      danger: true,
    });
    if (!ok) return;
    setBusy('remove');
    try {
      const out = await client.remove({ path });
      toast(`已移除（剩 ${out.count} 个库）`);
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  async function reindex(rebuild: boolean) {
    if (rebuild) {
      const ok = await dialog({
        title: '全量重建索引',
        message: '重建会对所有库重新计算全部片段向量（换模型、或索引疑似损坏时才需要）。',
        okText: '开始重建',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy('index');
    try {
      const out = await client.index({ rebuild });
      toast(`${rebuild ? '已重建' : '已增量更新'} ${out.count} 个库的索引（${((out.elapsedMs || 0) / 1000).toFixed(1)}s）`);
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  async function toggleWatch(on: boolean) {
    setBusy('watch');
    try {
      const out = await client.watch({ on });
      toast(out.running ? '守护已启动' : '守护已停止');
      await refreshWatch();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  if (err) return <div className="empty bad">接口调用失败：{err}</div>;

  const loading = st === null;
  const totals = st?.totals;
  const vaults = (st?.vaults || []).filter((v) => !v.missing);

  return (
    <div className="stack" style={{ padding: 16 }}>
      {dialogNode}
      <div className="card">
        <div className="colhead">
          <span>知识库总览</span>
          {loading ? <Spinner /> : (
            <span className="tag">
              {st?.zg?.installed ? `zg ${st.zg.version || ''}` : 'zg 未启用（内置关键词）'}
              {totals ? ` · ${totals.vaults} 个库` : ''}
            </span>
          )}
        </div>
        <dl className="kv">
          <div className="kv-row">
            <dt>链路</dt>
            <dd className="mono">知识库目录 → index → zg 索引 → query</dd>
          </div>
        </dl>

        <div className="row wrap">
          <div className="name">索引</div>
          <div className="acts">
            <span className="tag">
              {totals ? `${totals.vaults} 个库${totals.stale ? ` · 待更新 ${totals.stale}` : ''}` : '…'}
            </span>
          </div>
          <div className="desc">
            {vaults.length
              ? vaults.map((v) => `[${v.name}] ${v.indexed ? `${v.index?.coveragePercent ?? '?'}%` : '未建'}`).join('　')
              : '还没有知识库'}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="colhead">
          <span>知识库</span>
          {!loading && totals && <span className="tag">{totals.notes} 篇可索引 md</span>}
        </div>
        {loading && <div style={{ padding: 16 }}><Spinner label="正在读各库的索引状态…" /></div>}
        {!loading && st?.configured && (st.vaults || []).map((v) => (
          <div className="row wrap" key={v.path}>
            <div className="name mono" title={v.path}>[{v.name}] {v.path}</div>
            <div className="acts">
              {v.missing ? <span className="tag bad">目录不存在</span>
                : v.indexed ? (v.index?.stale ? <span className="tag">待更新</span> : <span className="tag strong">已建</span>)
                  : <span className="tag">未建</span>}
              <button className="btn small ghost" disabled={!!busy} onClick={() => removeVault(v.path, v.name)}>移除</button>
            </div>
            <div className="desc">
              {v.missing ? '路径已失效' : `${notesText(v)} · 模型 ${v.model || '（未记录）'}`}
              {v.hint ? <span className="muted">　{v.hint}</span> : null}
            </div>
          </div>
        ))}
        {!loading && !st?.configured && <div className="empty">{st?.hint || '还没有添加知识库'}</div>}
        <div className="toolbar" style={{ padding: 12 }}>
          <button className="btn ghost" disabled={!!busy} onClick={addVault}>{busy === 'add' ? '添加中…' : '添加目录'}</button>
          <button className="btn" disabled={!!busy || !st?.configured} onClick={() => reindex(false)}>
            {busy === 'index' ? '更新中…' : '更新索引（增量）'}
          </button>
          <button className="btn ghost" disabled={!!busy || !st?.configured} onClick={() => reindex(true)}>重建索引</button>
        </div>
        {!loading && st?.configured && (
          <div className="row wrap">
            <div className="name">守护</div>
            <div className="acts">
              <span className="tag">{w?.running ? '运行中' : '已停止'}</span>
              <button className="btn small ghost" disabled={!!busy} onClick={() => toggleWatch(!w?.running)}>
                {busy === 'watch' ? '…' : w?.running ? '停止' : '启动'}
              </button>
            </div>
            <div className="desc">
              {w?.running
                ? `监听 ${w.vaults.length} 个库 · 累计 ${w.runs} 次${w.errors ? ` · 错误 ${w.errors} 次` : ''}`
                : '未运行 —— 笔记改动不会自动进索引'}
            </div>
          </div>
        )}
        <CliHints module="kb" />
      </div>

      <div className="card">
        <div className="colhead"><span>数据目录</span></div>
        <dl className="kv">
          <div className="kv-row">
            <dt>store</dt>
            <dd><Copyable text={boot?.storePath || ''} className="mono" /></dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
