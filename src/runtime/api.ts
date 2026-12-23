// HTTP 路由层（OOP：ApiRouter 类）：路由表由 action.http 编译而来，与 CLI 同源。
//
// 这里没有手写路由 —— 每条路由都来自某个模块的 action 声明，
// 所以「面板上有按钮、CLI 里没命令」在结构上不可能发生。
// ApiRouter 在构造期把注册表的 actions 编译成排序好的路由表，
// handle() 是 PanelServer 的 /api/* 入口——一次编译，常驻复用。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { compileRoute, usageOf } from './spec.js';
import { normalizeCliValue, parseInput } from './zod-bridge.js';
import type { ZodBoundAction } from './action-decorator.js';
import { toErrorPayload, httpStatusOf, badInput } from '../core/errors/index.js';
import type { CompiledRoute } from './spec.js';
import fsp from 'node:fs/promises';

interface RouteEntry {
  action: ZodBoundAction;
  route: CompiledRoute;
}

// 逐段比较两条模式，决定谁该先匹配：**字面量段优先于参数段**，段数多的优先。
//
// 为什么要排序而不是按声明顺序：`GET /api/repos/status` 与 `GET /api/repos/:id`
// 都能匹配 `/api/repos/status`，谁先声明谁赢。一旦有人调整 actions 顺序，
// 前者就会被后者抢走——这种 bug 只在运行时、且只在特定路径上出现，极难排查。
//
// 正确比较：算"前 N 段里**字面量段**的总个数"，多者优先；同字数时
// 按"从左到右遇到的第一处分歧段"——字面量胜出。
// （无状态比较器，保持模块级纯函数——没有状态的东西不装进类里。）
function routeSpecificity(pattern: string): string[] {
  return pattern.split('/').filter(Boolean);
}

function compareRoutes(a: RouteEntry, b: RouteEntry): number {
  const pa = routeSpecificity((a.action.http as [string, string])[1]);
  const pb = routeSpecificity((b.action.http as [string, string])[1]);
  const litA = pa.filter((s) => !s.startsWith(':')).length;
  const litB = pb.filter((s) => !s.startsWith(':')).length;
  if (litA !== litB) return litB - litA; // 字面量段越多越具体
  if (pa.length !== pb.length) return pb.length - pa.length;
  for (let i = 0; i < pa.length; i++) {
    const litA2 = !pa[i]!.startsWith(':');
    const litB2 = !pb[i]!.startsWith(':');
    if (litA2 !== litB2) return litA2 ? -1 : 1;
  }
  return 0;
}

export function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function contentDisposition(filename: string): string {
  const name = String(filename || 'download.bin');
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function sendDownload(
  res: ServerResponse,
  { buffer, filename, contentType }: { buffer: Buffer | Uint8Array | string; filename: string; contentType?: string },
): void {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  res.writeHead(200, {
    'content-type': contentType || 'application/octet-stream',
    'content-length': String(buf.length),
    'content-disposition': contentDisposition(filename),
    'cache-control': 'no-store',
  });
  res.end(buf);
}

const DEFAULT_UPLOAD_MAX = 256 * 1024 * 1024;

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function readUpload(
  req: IncomingMessage,
  action: ZodBoundAction,
  tmpFiles: string[],
): Promise<{ file: string; uploadName: string }> {
  const max = Number(action.httpUpload?.maxBytes) || DEFAULT_UPLOAD_MAX;
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) {
    throw badInput(`上传文件过大：${fmtBytes(declared)}（上限 ${fmtBytes(max)}）`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
    size += b.length;
    if (size > max) throw badInput(`上传文件过大：超过上限 ${fmtBytes(max)}`);
    chunks.push(b);
  }
  const buf = Buffer.concat(chunks);
  if (!buf.length) throw badInput('上传的文件是空的');

  const file = join(tmpdir(), `kn-upload-${Date.now()}-${randomBytes(4).toString('hex')}.zip`);
  await fsp.writeFile(file, buf);
  tmpFiles.push(file);

  const rawName = req.headers['x-kn-filename'];
  let uploadName = '';
  if (rawName) {
    try {
      uploadName = basename(decodeURIComponent(String(rawName)));
    } catch {
      uploadName = basename(String(rawName));
    }
  }
  return { file, uploadName };
}

function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const h = new URL(origin).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

export class ApiRouter {
  private readonly routes: RouteEntry[];

  constructor(actions: readonly ZodBoundAction[]) {
    this.routes = actions
      .filter((a) => a.http)
      .map((action) => ({
        action,
        route: compileRoute(action as { http: readonly [string, string] }),
      }))
      .sort(compareRoutes);
  }

  /** PanelServer 的 /api/* 入口：逐条尝试路由表，命中即执行并回 JSON。 */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = (req.method || 'GET').toUpperCase();

    for (const { action, route } of this.routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(url.pathname);
      if (!m) continue;

    if (method !== 'GET' && method !== 'HEAD' && !originAllowed(req)) {
      sendJson(res, 403, {
        ok: false,
        error: '跨站请求被拒绝（面板仅接受本机来源）',
        code: 'BLOCKED',
      });
      return;
    }

    const tmpFiles: string[] = [];
    let uploadNameForAction: string | undefined;
    try {
      // 单一通道：路由参数 / query / body 里的值统一过 normalizeCliValue
      // （route 与 query 天然是字符串；body 的 JSON 值归一化是幂等的），
      // 再 zod 校验。出参不守 schema——实现即契约（前端类型从实现推断）。
      const fields = action.fields;
      const usage = usageOf(action);
      const raw: Record<string, unknown> = {};
      route.keys.forEach((k, i) => {
        const f = fields.find((x) => x.name === k);
        const v = decodeURIComponent(m[i + 1]!);
        raw[k] = f ? normalizeCliValue(f, v) : v;
      });
      const ctype = String(req.headers['content-type'] || '').toLowerCase();
      if (method === 'GET' || method === 'HEAD') {
        // query 里的未知键忽略（面板可能带缓存穿透参数）；CLI 侧未知 flag 是报错的
        for (const [k, v] of url.searchParams) {
          const f = fields.find((x) => x.name === k);
          if (f) raw[k] = normalizeCliValue(f, v);
        }
      } else if (action.httpUpload && ctype && !ctype.includes('application/json')) {
        // 原始字节上传：body 是文件本身，其余参数只能走 query string（同样要归一化）
        for (const [k, v] of url.searchParams) {
          const f = fields.find((x) => x.name === k);
          raw[k] = f ? normalizeCliValue(f, v) : v;
        }
        const up = await readUpload(req, action, tmpFiles);
        Object.assign(raw, up);
        // uploadName 不属于 zod input，parse 后单独塞进 payload（供 obsidian import 回显）
        uploadNameForAction = up.uploadName;
      } else {
        const body = await this.readBody(req);
        for (const [k, v] of Object.entries(body)) {
          const f = fields.find((x) => x.name === k);
          raw[k] = f ? normalizeCliValue(f, v) : v;
        }
      }
      const parsed = parseInput(action.input, raw, usage);
      // stream 模式：把 req/res/url 透传给 run，让 action 自己接管响应（SSE 等）。
      // 必须在 parse 之后注入——zod v4 默认剥未知键，__raw 先塞会被校验丢掉。
      if (action.stream) {
        const payload = { ...(parsed as Record<string, unknown>), __raw: { req, res, url } };
        await action.run(payload, { transport: 'http' });
        return;
      }
      const payload = uploadNameForAction !== undefined
        ? { ...(parsed as Record<string, unknown>), uploadName: uploadNameForAction }
        : parsed;
      const data = await action.run(payload, { transport: 'http' });
      const downloadable = data as { download?: { buffer: Buffer | Uint8Array | string; filename: string; contentType?: string } } | null;
      if (action.httpFile && downloadable && downloadable.download) {
        sendDownload(res, downloadable.download);
      } else {
        sendJson(res, 200, { ok: true, data });
      }
    } catch (err) {
      const p = toErrorPayload(err);
      const payload: Record<string, unknown> = { ok: false, error: p.message, code: p.code };
      if (p.details !== undefined) payload.details = p.details;
      sendJson(res, httpStatusOf(p.code), payload);
    } finally {
      for (const f of tmpFiles) await fsp.unlink(f).catch(() => {});
    }
    return;
    }

    sendJson(res, 404, { ok: false, error: '接口不存在: ' + method + ' ' + url.pathname });
  }

  private async readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 4 * 1024 * 1024) throw badInput('请求体过大（上限 4MB）');
      chunks.push(c as Buffer);
    }
    if (!chunks.length) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    } catch (e) {
      throw badInput(`请求体不是合法 JSON: ${(e as { message?: string })?.message || e}`);
    }
  }
}

// 兼容入口：旧测试与外部调用方按 handleApi(req, res, url) 使用（内部走单例路由表）。
let compatRouter: ApiRouter | null = null;
export async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!compatRouter) {
    const { registry } = await import('./registry.js');
    compatRouter = new ApiRouter(registry.actions);
  }
  return compatRouter.handle(req, res, url);
}
