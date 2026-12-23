// 首页：项目信息 + CLI↔HTTP 对照表 + 主题选择（冷启动只拉 bootstrap 与内存命令表）。
import { useEffect, useState } from 'react';
import { client } from '../shared.js';
import { useStore } from '../../store.js';
import { Spinner } from '../../components/ui/index.js';
import { ThemePicker } from '../../components/theme/index.js';
import { CliHints } from '../../components/cli-hints/index.js';

interface RouteRow {
  id: string;
  module: string;
  cli: string;
  http: string | null;
  summary?: string;
}

export default function HomePage() {
  const { boot } = useStore();
  const [routes, setRoutes] = useState<{ count: number; routes: RouteRow[] } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    client
      .routes()
      .then((r) => setRoutes(r as unknown as { count: number; routes: RouteRow[] }))
      .catch((e) => setErr(String((e as { message?: string }).message || e)));
  }, []);

  if (err) return <div className="empty bad">接口调用失败：{err}</div>;

  return (
    <div className="stack" style={{ padding: 16 }}>
      <div className="card">
        <div className="colhead">项目信息</div>
        <dl className="kv">
          <div className="kv-row"><dt>名称</dt><dd className="mono">{boot?.app?.name || '—'}</dd></div>
          <div className="kv-row"><dt>版本</dt><dd className="mono">{boot?.app?.version || '—'}</dd></div>
          <div className="kv-row"><dt>存储</dt><dd className="mono nowrap">{boot?.storePath || '—'}</dd></div>
          <div className="kv-row"><dt>默认路径</dt><dd className="mono nowrap">{boot?.storeDefault || '—'}</dd></div>
          <div className="kv-row"><dt>主题</dt><dd><ThemePicker /></dd></div>
        </dl>
      </div>

      <div className="card">
        <div className="colhead">
          <span>CLI 命令与 HTTP 路由（同源）</span>
          {routes ? <span className="tag">{routes.count} 条</span> : <Spinner />}
        </div>
        {(routes?.routes || []).map((r) => (
          <div className="row" key={r.id}>
            <div className="name mono">{r.cli}</div>
            <div className="desc mono muted">{r.http || '(仅 CLI)'}</div>
            <div className="acts"><span className="tag">{r.module}</span></div>
          </div>
        ))}
        {routes && !routes.routes.length && <div className="empty">暂无命令</div>}
        <CliHints module="home" />
      </div>
    </div>
  );
}
