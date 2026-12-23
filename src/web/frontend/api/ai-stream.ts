// 面板侧流式执行 AI 命令：POST /api/obsidian/ai/stream（SSE over fetch）。
//
// 为什么不走生成的 client：SSE 不是 req/resp 形状，stream action 不进 typed
// client（见 runtime/codegen.ts）；而且面板原来的 api() 有 30 秒总超时，AI 命令
// 常跑几分钟会被浏览器 abort 成「请求超时」、看不到任何终端输出。这里直接
// fetch + ReadableStream，边收帧边回调，不设总超时（服务端按 --timeout 兜底）。
export interface AiResult {
  status: string;
  ok: boolean;
  command: string;
  exitCode: number;
  elapsedMs: number;
  stdout: string;
  stderr: string;
  error: string | null;
  warning: string | null;
}

export interface AiStreamEvent {
  type: 'start' | 'stdout' | 'stderr' | 'done' | 'error';
  command?: string;
  text?: string;
  result?: AiResult;
  error?: string;
}

export interface AiStreamInput {
  prompt?: string;
  file?: string;
  link?: string;
  timeout?: number;
  vault?: string;
}

function parseFrame(frame: string): AiStreamEvent | null {
  const data = frame
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trimStart())
    .join('\n');
  if (!data) return null;
  try {
    return JSON.parse(data) as AiStreamEvent;
  } catch {
    return null;
  }
}

/** 起一条流式 AI 命令：每收到一个事件就回调 onEvent，返回最终结果。 */
export async function runObsidianAiStream(
  input: AiStreamInput,
  onEvent: (ev: AiStreamEvent) => void,
): Promise<AiResult> {
  const res = await fetch('/api/obsidian/ai/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const ctype = res.headers.get('content-type') || '';
  if (!res.ok || !ctype.includes('text/event-stream')) {
    // 配置缺失等前置错误仍走 JSON 信封
    let message = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { ok?: boolean; error?: string };
      if (j && j.ok === false && j.error) message = j.error;
    } catch {
      /* 不是 JSON：保留 HTTP 状态 */
    }
    throw new Error(message);
  }
  if (!res.body) throw new Error('浏览器不支持流式响应');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let final: AiResult | null = null;

  const handle = (frame: string): void => {
    const ev = parseFrame(frame);
    if (!ev) return;
    if (ev.type === 'done' && ev.result) final = ev.result;
    onEvent(ev);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx = buf.indexOf('\n\n');
    while (idx >= 0) {
      handle(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
      idx = buf.indexOf('\n\n');
    }
  }
  buf += decoder.decode();
  if (buf.trim()) handle(buf);
  if (!final) throw new Error('AI 命令流意外结束（未收到 done 结果）');
  return final;
}
