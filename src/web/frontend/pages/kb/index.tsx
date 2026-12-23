// 知识库检索页：只做检索。库与索引管理在「流水线」页——那要逐库起 zg 子进程，
// 检索页不该为它买单（冷启动不请求任何管理状态）。
import { useState } from 'react';
import { client, type KbQueryResult } from '../shared.js';
import { Highlight, Spinner, useToast } from '../../components/ui/index.js';
import { CliHints } from '../../components/cli-hints/index.js';

const LIMIT = 7;

export default function KbPage() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<KbQueryResult | null>(null);

  async function search(e?: { preventDefault(): void }) {
    e?.preventDefault();
    const text = q.trim();
    if (!text) return;
    setBusy(true);
    try {
      setRes((await client.query({ q: text, limit: LIMIT })) as unknown as KbQueryResult);
    } catch (err) {
      toast(String((err as { message?: string })?.message || err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ padding: 16 }}>
      <div className="card">
        <div className="colhead">
          <span>检索</span>
          <span className="tag">zg 可用时混合三路 · 否则内置关键词</span>
        </div>
        <form className="toolbar" style={{ padding: 12 }} onSubmit={search}>
          <input
            style={{ flex: 1, minWidth: 240 }}
            value={q}
            placeholder="用自然语言问，例如：登录页为什么提示超时"
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn" type="submit" disabled={busy || !q.trim()}>
            {busy ? '检索中…' : '检索'}
          </button>
        </form>

        {res?.needIndex && <div className="empty">{res.hint}</div>}

        {res && !res.needIndex && (
          res.hits.length ? (
            <div>
              <div className="muted" style={{ padding: '4px 12px' }}>
                命中 {res.hits.length}/{res.totalHits} 条 · {((res.elapsedMs || 0) / 1000).toFixed(1)}s
                {res.engine ? ` · 引擎 ${res.engine}` : ''}
                {res.searched && res.searched.length > 1 ? ` · 检索了 ${res.searched.length} 个库` : ''}
                <span> · <mark className="hl">黄底</mark> = 字面命中</span>
              </div>
              {res.hits.map((h) => (
                <div className="row wrap" key={`${h.vault}-${h.n}-${h.path}-${h.start}`}>
                  <div className="name mono">
                    {res.searched && res.searched.length > 1 ? <span className="muted">[{h.vaultName}] </span> : null}
                    {h.path}:{h.start}-{h.end}
                    {h.heading ? (
                      <span className="muted"> · <Highlight text={h.heading} query={res.query} /></span>
                    ) : null}
                  </div>
                  <div className="acts">
                    {h.matchedBy.map((m) => <span className="tag" key={m}>{m}</span>)}
                    {h.score != null ? <span className="tag">{h.score.toFixed(3)}</span> : null}
                  </div>
                  <div className="desc">
                    <div className="snippet-box">
                      <pre>{h.snippet ? <Highlight text={h.snippet} query={res.query} /> : '（无片段：preview=none）'}</pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">没有命中——换个说法再试，或先确认索引是最新的（流水线页）</div>
          )
        )}
        {busy && !res && <div style={{ padding: 16 }}><Spinner label="检索中…" /></div>}
        <CliHints module="kb" />
      </div>
    </div>
  );
}
