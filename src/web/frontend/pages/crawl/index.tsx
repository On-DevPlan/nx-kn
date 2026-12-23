// 采集页：采集源管理（添加 / 抓取 / 移除）。
import { useCallback, useEffect, useState } from 'react';
import { client, type CrawlListResult } from '../shared.js';
import { Spinner, useDialog, useToast } from '../../components/ui/index.js';
import { CliHints } from '../../components/cli-hints/index.js';

const CRAWL_TIMEOUT = 900_000;

const ENGINE_OPTIONS = [
  { value: 'skill-seekers', label: 'Skill Seekers（外部引擎 · 需 Python 3.10+/uv）' },
  { value: 'node', label: '内置 Node（零依赖 · 只收静态 HTML）' },
];

function engineLabel(e: string): string {
  return e === 'skill-seekers' ? 'Skill Seekers' : 'Node';
}

function fmtTime(iso: unknown): string {
  if (!iso) return '（未抓取）';
  try {
    return new Date(String(iso)).toLocaleString();
  } catch {
    return String(iso);
  }
}

export default function CrawlPage() {
  const toast = useToast();
  const { dialog, node: dialogNode } = useDialog();
  const [st, setSt] = useState<CrawlListResult | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSt((await client.crawlList()) as unknown as CrawlListResult);
      setErr('');
    } catch (e) {
      setErr(String((e as { message?: string }).message || e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function addSource() {
    const r = (await dialog({
      title: '添加采集源',
      message:
        '填入一个文档站地址，或一个本地目录路径（如 Obsidian vault）。\n' +
        '文档站：抓取页面清洗成 markdown；本地目录：用 Skill Seekers 整理成结构化 markdown。\n' +
        '默认引擎 Skill Seekers（需 Python 3.10+/uv）；纯静态站点想零依赖可选内置 Node（本地目录只支持 Skill Seekers）。',
      input: true,
      placeholder: 'https://vitepress.dev/guide/ 或 D:\\Obsidian Vault',
      okText: '添加',
    })) as string | null;
    if (!r) return;
    setBusy('add');
    try {
      const out = await client.crawlAdd({ url: r, engine: 'skill-seekers' });
      toast(`已添加采集源 [${out.name}] · 引擎 ${engineLabel(out.engine)}`);
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  async function crawlAll(rebuild: boolean) {
    if (!st?.count) return;
    if (rebuild) {
      const ok = await dialog({
        title: '重新抓取全部采集源',
        message: '全量重抓会忽略已存内容哈希、把所有页面重新写一遍。只是站点更新了的话，用「抓取更新」即可。',
        okText: '开始重抓',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy('run');
    try {
      const out = await client.run({ rebuild });
      const t = out.totals;
      toast(
        `已${rebuild ? '全量重抓' : '抓取更新'} ${out.count} 个源：新增 ${t.added} / 更新 ${t.updated} / 未变 ${t.unchanged}` +
          (t.failed ? ` · 失败 ${t.failed} 页` : ''),
      );
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  async function removeSource(name: string) {
    const ok = await dialog({
      title: '移除采集源',
      message: `把 [${name}] 从采集源列表移除？默认只解登记，抓下来的文件与索引保留。`,
      okText: '移除',
      danger: true,
    });
    if (!ok) return;
    setBusy('remove');
    try {
      await client.crawlRemove({ name });
      toast(`已移除 [${name}]`);
      await refresh();
    } catch (e) {
      toast(String((e as { message?: string }).message || e));
    } finally {
      setBusy('');
    }
  }

  if (err) return <div className="empty bad">接口调用失败：{err}</div>;

  const loading = st === null;
  return (
    <div className="stack" style={{ padding: 16 }}>
      {dialogNode}
      <div className="card">
        <div className="colhead">
          <span>资料采集</span>
          {loading ? <Spinner /> : <span className="tag">{st.count} 个源</span>}
        </div>
        <dl className="kv">
          <div className="kv-row">
            <dt>流程</dt>
            <dd className="mono">抓取 → 清洗成 markdown → 自动登记为知识库 → 建索引 → 检索</dd>
          </div>
          <div className="kv-row">
            <dt>引擎</dt>
            <dd className="mono">
              默认 Skill Seekers（外部，需 Python 3.10+/uv）；可切内置 Node（零依赖，只收静态 HTML）
            </dd>
          </div>
        </dl>

        {!loading && !st.count && <div className="empty">还没有采集源 —— 点「添加采集源」</div>}
        {!loading && st.sources.map((s) => (
          <div className="row wrap" key={s.name}>
            <div className="name mono" title={s.dir}>[{s.name}] {s.url}</div>
            <div className="acts">
              {s.kind === 'local' ? <span className="tag strong">本地目录</span> : null}
              <span className="tag">{engineLabel(s.engine)}</span>
              {s.registered ? <span className="tag strong">已入知识库</span> : <span className="tag">未入知识库</span>}
              {s.failed > 0 ? <span className="tag bad">失败 {s.failed}</span> : null}
              <button className="btn small ghost" disabled={!!busy} onClick={() => removeSource(s.name)}>移除</button>
            </div>
            <div className="desc">
              {`${s.pages} 页 · 上次抓取 ${fmtTime(s.lastRunAt)} · 范围 ${s.include}（≤${s.max}）`}
            </div>
          </div>
        ))}

        <div className="toolbar" style={{ padding: 12 }}>
          <button className="btn ghost" disabled={!!busy} onClick={addSource}>{busy === 'add' ? '添加中…' : '添加采集源'}</button>
          <button className="btn" disabled={!!busy || !st?.count} onClick={() => crawlAll(false)}>
            {busy === 'run' ? '抓取中…' : '抓取更新（增量）'}
          </button>
          <button className="btn ghost" disabled={!!busy || !st?.count} onClick={() => crawlAll(true)}>重新抓取（全量）</button>
        </div>
        <CliHints module="crawl" />
      </div>
      <div className="muted" style={{ paddingLeft: 4, fontSize: 11 }}>
        提示：抓取是慢操作（内置引擎串行 + 节流；外部引擎首次可能要拉依赖），最长等 {CRAWL_TIMEOUT / 60000} 分钟。
        引擎选项：{ENGINE_OPTIONS.map((o) => o.value).join(' / ')}。
      </div>
    </div>
  );
}
