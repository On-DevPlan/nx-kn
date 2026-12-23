// AUTO-GENERATED —— 由 scripts/gen-api-client.mjs（src/runtime/codegen.ts）生成，勿手改。
//
// 类型来自 zod schema（import type，zod 运行时不进浏览器包）；运行时校验在服务端
// （runtime/zod-bridge.ts，CLI 与 HTTP 共用同一份 schema）。传输层是手写的那一半：
// 调 createApiClient 时传入 api/client.ts 的 api() 即可。
// 重新生成：pnpm gen:api。新鲜度由 tests/unit/api-client.test.mjs 对账。

import type { z } from 'zod';
import type {
  BootstrapAction,
  HealthAction,
  RoutesAction,
  SkillInstallAction,
  StorePathAction,
} from '../../../modules/home/actions/_manifest.generated.js';
import type {
  KbAddAction,
  KbIndexAction,
  KbListAction,
  KbQueryAction,
  KbRemoveAction,
  KbStatusAction,
  KbWatchAction,
  KbWatchStatusAction,
} from '../../../modules/kb/actions/_manifest.generated.js';
import type {
  ObsidianAiAction,
  ObsidianAskAction,
  ObsidianAssetAction,
  ObsidianCheckAction,
  ObsidianDeleteAction,
  ObsidianExportAction,
  ObsidianFrontmatterAction,
  ObsidianGetAction,
  ObsidianImportAction,
  ObsidianMkdirAction,
  ObsidianMoveAction,
  ObsidianNoteAction,
  ObsidianProjectsAction,
  ObsidianReadAction,
  ObsidianRepairAction,
  ObsidianScanAction,
  ObsidianSetAction,
  ObsidianSpecAction,
  ObsidianTreeAction,
  ObsidianVaultsAction,
  ObsidianWriteAction,
  PromptGetAction,
} from '../../../modules/obsidian/actions/_manifest.generated.js';
import type {
  ApiDocAction,
  ContractAction,
} from '../../../modules/platform/actions/_manifest.generated.js';
import type {
  GetSettingsAction,
  SetSettingsAction,
} from '../../../modules/settings/actions/_manifest.generated.js';

/** 传输层契约（手写的那一半）：返回 data（错误信封由 api() 拆好，失败即 throw）。 */
export interface Transport {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
}

export interface ApiClient {
/** OpenAPI 文档（从 action 声明自动生成） */
  doc(): Promise<Awaited<ReturnType<InstanceType<typeof ApiDocAction>['run']>>>;
/** 契约快照：带 output 的 action + 指纹（端侧据此对账自己是不是旧契约） */
  contract(): Promise<Awaited<ReturnType<InstanceType<typeof ContractAction>['run']>>>;
/** 一次取齐面板启动所需的全部上下文 */
  bootstrap(): Promise<Awaited<ReturnType<InstanceType<typeof BootstrapAction>['run']>>>;
/** 自检：存储可读、命令表可生成 */
  health(): Promise<Awaited<ReturnType<InstanceType<typeof HealthAction>['run']>>>;
/** 列出 CLI 命令与 HTTP 路由的对照表 */
  routes(): Promise<Awaited<ReturnType<InstanceType<typeof RoutesAction>['run']>>>;
/** 把随包 skill 装到 ~/.claude/skills；[name] / --group 二选一（都不传 = 默认）；--all 装全部并直接覆盖 */
  skillInstall(input?: z.input<InstanceType<typeof SkillInstallAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof SkillInstallAction>['run']>>>;
/** 显示存储路径（可用环境变量覆盖） */
  store(): Promise<Awaited<ReturnType<InstanceType<typeof StorePathAction>['run']>>>;
/** 项目域提问的位置入口：定位/首次初始化 Base-<项目名>.md，把提问清洗后以 [[…]] 追加到根文档末尾（幂等） */
  ask(input?: z.input<InstanceType<typeof ObsidianAskAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianAskAction>['run']>>>;
/** 校验新笔记：--new-file 单独用 = 写后验收（免快照，直接给 passed/收敛结论）；--snapshot 存快照；--snapshot-before + --new-file 做差分 */
  check(input?: z.input<InstanceType<typeof ObsidianCheckAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianCheckAction>['run']>>>;
/** 把一个或多个项目导出成 zip（含 manifest.json：项目名 / project 绑定 / 逐文件 sha256；不含索引） */
  export(input?: z.input<InstanceType<typeof ObsidianExportAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianExportAction>['run']>>>;
/** 生成新笔记的 frontmatter YAML 段（creatime / tags / bklink，可加 project=<项目根>、--spec <key> 链接规范文档） */
  frontmatter(input: z.input<InstanceType<typeof ObsidianFrontmatterAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianFrontmatterAction>['run']>>>;
/** 读取附件：HTTP 直接回字节（带正确 content-type），CLI 只给路径与元信息 */
  asset(input: z.input<InstanceType<typeof ObsidianAssetAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianAssetAction>['run']>>>;
/** 删除文件或目录（默认移入 .trash；--purge 永久删除） */
  delete(input: z.input<InstanceType<typeof ObsidianDeleteAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianDeleteAction>['run']>>>;
/** 创建一个目录（可多级；已存在时如实报 created=false） */
  mkdir(input: z.input<InstanceType<typeof ObsidianMkdirAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianMkdirAction>['run']>>>;
/** 改名 / 移动文件或目录（目标已存在时默认拒绝，--overwrite 才覆盖） */
  move(input: z.input<InstanceType<typeof ObsidianMoveAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianMoveAction>['run']>>>;
/** 读一篇笔记的全文与 sha256（编辑器用它做乐观锁基准） */
  note(input: z.input<InstanceType<typeof ObsidianNoteAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianNoteAction>['run']>>>;
/** 列出一个目录的内容（目录 / 笔记 / 附件 / 其他，带大小与修改时间） */
  tree(input?: z.input<InstanceType<typeof ObsidianTreeAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianTreeAction>['run']>>>;
/** 列出可选的 Obsidian 仓库（配置 + 知识库登记库 + 环境变量，标出当前生效的那个） */
  vaults(input?: z.input<InstanceType<typeof ObsidianVaultsAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianVaultsAction>['run']>>>;
/** 写入 / 更新一篇笔记（整篇覆盖；带 expectedSha256 时做乐观锁校验） */
  write(input: z.input<InstanceType<typeof ObsidianWriteAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianWriteAction>['run']>>>;
/** 读取 obsidian 配置与解析后的路径（vault 来源、规范文档登记表、文档存在性） */
  get(input?: z.input<InstanceType<typeof ObsidianGetAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianGetAction>['run']>>>;
/** 从 zip 导入项目（以 manifest 为准逐文件校验 sha256；同名项目默认拒绝，--force 覆盖并先整目录备份） */
  import(input: z.input<InstanceType<typeof ObsidianImportAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianImportAction>['run']>>>;
/** 列出 vault 里 projects/ 下的项目树（每个项目的文档清单、根文档是否就位、未解析链接数；只读，不创建任何文件） */
  projects(input?: z.input<InstanceType<typeof ObsidianProjectsAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianProjectsAction>['run']>>>;
/** 读一篇 vault 笔记的内容（走与 scan 同一条解码链，GBK/BOM 免乱码；--from/--to 取行区间） */
  read(input: z.input<InstanceType<typeof ObsidianReadAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianReadAction>['run']>>>;
/** 按 settings.aiCommand 起一个 AI 子进程执行修复（如 claude -p {prompt}）；返回命令、退出码与输出摘录 */
  ai(input?: z.input<InstanceType<typeof ObsidianAiAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianAiAction>['run']>>>;
/** 按 RPress 文件夹语法补全未解析双链：出处 A 文档 → 建 A/ 目录 → 写 A/<链接>.md（自动 frontmatter） */
  repair(input?: z.input<InstanceType<typeof ObsidianRepairAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianRepairAction>['run']>>>;
/** 扫未解析双链（--project <项目根> 时只扫该项目的目录，多项目并发互不干扰；不带则扫全库） */
  scan(input?: z.input<InstanceType<typeof ObsidianScanAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianScanAction>['run']>>>;
/** 写入 obsidian 配置（vault=<绝对路径> / docs.<key>=<相对vault根的路径>，可多个；空值=注销该登记项；白名单外的键被拒绝） */
  set(input?: z.input<InstanceType<typeof ObsidianSetAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianSetAction>['run']>>>;
/** 取内容规范文档：不给 --doc 列出登记项；给了 --doc 直接输出该文档全文（skill 靠它拿「内容要求」） */
  spec(input?: z.input<InstanceType<typeof ObsidianSpecAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof ObsidianSpecAction>['run']>>>;
/** 输出精简版红链修复提示词（流程/要求，约一屏）+ 知识库根现算上下文（工作目录、未解析红链/目标/frontmatter、自带 cd 的校验命令） */
  promptGet(input?: z.input<InstanceType<typeof PromptGetAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof PromptGetAction>['run']>>>;
/** 读取全部设置（store.json 的 settings 键） */
  settingsGet(): Promise<Awaited<ReturnType<InstanceType<typeof GetSettingsAction>['run']>>>;
/** 写入设置（CLI 用 k=v 形式，可多个；面板发 JSON 裸键；白名单外的键会被拒绝） */
  settingsSet(input?: z.input<InstanceType<typeof SetSettingsAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof SetSettingsAction>['run']>>>;
/** 把一个 vault 加进知识库列表（按绝对路径去重；可加多个，检索时一起搜） */
  add(input: z.input<InstanceType<typeof KbAddAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbAddAction>['run']>>>;
/** 对全部知识库建 / 增索引（默认增量、只收 md；--root 只处理一个；需 zg 引擎） */
  index(input?: z.input<InstanceType<typeof KbIndexAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbIndexAction>['run']>>>;
/** 列出已登记的知识库目录及其索引状态 */
  list(): Promise<Awaited<ReturnType<InstanceType<typeof KbListAction>['run']>>>;
/** 混合检索（zg 可用时精确 + 关键词 + 语义；zg 不可用时自动回退内置关键词），跨库按分合并 */
  query(input: z.input<InstanceType<typeof KbQueryAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbQueryAction>['run']>>>;
/** 从知识库列表移除一个目录（只解除登记，不删磁盘上的索引） */
  remove(input: z.input<InstanceType<typeof KbRemoveAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbRemoveAction>['run']>>>;
/** 知识库与索引状态（zg 可用性、各库笔记数、索引覆盖度、生效模型） */
  status(input?: z.input<InstanceType<typeof KbStatusAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbStatusAction>['run']>>>;
/** 查看守护状态（是否在跑、监听哪些库、最近刷新记录） */
  watchStatus(): Promise<Awaited<ReturnType<InstanceType<typeof KbWatchStatusAction>['run']>>>;
/** 守护：常驻监听各库，笔记一变就自动跑增量索引（--on false 停止） */
  watch(input?: z.input<InstanceType<typeof KbWatchAction>['_input']>): Promise<Awaited<ReturnType<InstanceType<typeof KbWatchAction>['run']>>>;
}

export function createApiClient(transport: Transport): ApiClient {
  return {
    // action: api.doc
    async doc() {
      const path = `/api/api-docs`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ApiDocAction>['run']>>;
    },
    // action: system.contract
    async contract() {
      const path = `/api/contract`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ContractAction>['run']>>;
    },
    // action: home.bootstrap
    async bootstrap() {
      const path = `/api/bootstrap`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof BootstrapAction>['run']>>;
    },
    // action: home.health
    async health() {
      const path = `/api/health`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof HealthAction>['run']>>;
    },
    // action: home.routes
    async routes() {
      const path = `/api/routes`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof RoutesAction>['run']>>;
    },
    // action: home.skillInstall
    async skillInstall(input?: z.input<InstanceType<typeof SkillInstallAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof SkillInstallAction>['_input']>);
      const path = `/api/skill/install`;
      const body = { "name": inp["name"], "all": inp["all"], "group": inp["group"], "to": inp["to"], "force": inp["force"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof SkillInstallAction>['run']>>;
    },
    // action: home.store
    async store() {
      const path = `/api/store`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof StorePathAction>['run']>>;
    },
    // action: obsidian.ask
    async ask(input?: z.input<InstanceType<typeof ObsidianAskAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianAskAction>['_input']>);
      const path = `/api/obsidian/ask`;
      const body = { "question": inp["question"], "project": inp["project"], "project-name": inp["project-name"], "source": inp["source"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianAskAction>['run']>>;
    },
    // action: obsidian.check
    async check(input?: z.input<InstanceType<typeof ObsidianCheckAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianCheckAction>['_input']>);
      const path = `/api/obsidian/check`;
      const body = { "snapshot": inp["snapshot"], "snapshot-before": inp["snapshot-before"], "new-file": inp["new-file"], "link": inp["link"], "project": inp["project"], "project-name": inp["project-name"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianCheckAction>['run']>>;
    },
    // action: obsidian.export
    async export(input?: z.input<InstanceType<typeof ObsidianExportAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianExportAction>['_input']>);
      const path = `/api/obsidian/export`;
      const body = { "name": inp["name"], "all": inp["all"], "out": inp["out"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianExportAction>['run']>>;
    },
    // action: obsidian.frontmatter
    async frontmatter(input: z.input<InstanceType<typeof ObsidianFrontmatterAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianFrontmatterAction>['_input']>);
      let path = `/api/obsidian/frontmatter`;
      const q = new URLSearchParams();
      if (inp["link"] !== undefined) q.set("link", String(inp["link"]));
      if (inp["source"] !== undefined) q.set("source", String(inp["source"]));
      if (inp["locate"] !== undefined) q.set("locate", String(inp["locate"]));
      if (inp["project"] !== undefined) q.set("project", String(inp["project"]));
      if (inp["spec"] !== undefined) q.set("spec", String(inp["spec"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianFrontmatterAction>['run']>>;
    },
    // action: obsidian.asset
    async asset(input: z.input<InstanceType<typeof ObsidianAssetAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianAssetAction>['_input']>);
      let path = `/api/obsidian/asset`;
      const q = new URLSearchParams();
      if (inp["file"] !== undefined) q.set("file", String(inp["file"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianAssetAction>['run']>>;
    },
    // action: obsidian.delete
    async delete(input: z.input<InstanceType<typeof ObsidianDeleteAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianDeleteAction>['_input']>);
      const path = `/api/obsidian/delete`;
      const body = { "path": inp["path"], "purge": inp["purge"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianDeleteAction>['run']>>;
    },
    // action: obsidian.mkdir
    async mkdir(input: z.input<InstanceType<typeof ObsidianMkdirAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianMkdirAction>['_input']>);
      const path = `/api/obsidian/mkdir`;
      const body = { "dir": inp["dir"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianMkdirAction>['run']>>;
    },
    // action: obsidian.move
    async move(input: z.input<InstanceType<typeof ObsidianMoveAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianMoveAction>['_input']>);
      const path = `/api/obsidian/move`;
      const body = { "from": inp["from"], "to": inp["to"], "overwrite": inp["overwrite"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianMoveAction>['run']>>;
    },
    // action: obsidian.note
    async note(input: z.input<InstanceType<typeof ObsidianNoteAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianNoteAction>['_input']>);
      let path = `/api/obsidian/note`;
      const q = new URLSearchParams();
      if (inp["file"] !== undefined) q.set("file", String(inp["file"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianNoteAction>['run']>>;
    },
    // action: obsidian.tree
    async tree(input?: z.input<InstanceType<typeof ObsidianTreeAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianTreeAction>['_input']>);
      let path = `/api/obsidian/tree`;
      const q = new URLSearchParams();
      if (inp["dir"] !== undefined) q.set("dir", String(inp["dir"]));
      if (inp["all"] !== undefined) q.set("all", String(inp["all"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianTreeAction>['run']>>;
    },
    // action: obsidian.vaults
    async vaults(input?: z.input<InstanceType<typeof ObsidianVaultsAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianVaultsAction>['_input']>);
      let path = `/api/obsidian/vaults`;
      const q = new URLSearchParams();
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianVaultsAction>['run']>>;
    },
    // action: obsidian.write
    async write(input: z.input<InstanceType<typeof ObsidianWriteAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianWriteAction>['_input']>);
      const path = `/api/obsidian/note`;
      const body = { "file": inp["file"], "content": inp["content"], "expectedSha256": inp["expectedSha256"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianWriteAction>['run']>>;
    },
    // action: obsidian.get
    async get(input?: z.input<InstanceType<typeof ObsidianGetAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianGetAction>['_input']>);
      let path = `/api/obsidian`;
      const q = new URLSearchParams();
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianGetAction>['run']>>;
    },
    // action: obsidian.import
    async import(input: z.input<InstanceType<typeof ObsidianImportAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianImportAction>['_input']>);
      const path = `/api/obsidian/import`;
      const body = { "file": inp["file"], "force": inp["force"], "dry-run": inp["dry-run"], "project-path": inp["project-path"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianImportAction>['run']>>;
    },
    // action: obsidian.projects
    async projects(input?: z.input<InstanceType<typeof ObsidianProjectsAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianProjectsAction>['_input']>);
      let path = `/api/obsidian/projects`;
      const q = new URLSearchParams();
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianProjectsAction>['run']>>;
    },
    // action: obsidian.read
    async read(input: z.input<InstanceType<typeof ObsidianReadAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianReadAction>['_input']>);
      let path = `/api/obsidian/read`;
      const q = new URLSearchParams();
      if (inp["file"] !== undefined) q.set("file", String(inp["file"]));
      if (inp["from"] !== undefined) q.set("from", String(inp["from"]));
      if (inp["to"] !== undefined) q.set("to", String(inp["to"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianReadAction>['run']>>;
    },
    // action: obsidian.ai
    async ai(input?: z.input<InstanceType<typeof ObsidianAiAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianAiAction>['_input']>);
      const path = `/api/obsidian/ai`;
      const body = { "prompt": inp["prompt"], "file": inp["file"], "link": inp["link"], "timeout": inp["timeout"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianAiAction>['run']>>;
    },
    // action: obsidian.repair
    async repair(input?: z.input<InstanceType<typeof ObsidianRepairAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianRepairAction>['_input']>);
      const path = `/api/obsidian/repair`;
      const body = { "link": inp["link"], "source": inp["source"], "dry-run": inp["dry-run"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianRepairAction>['run']>>;
    },
    // action: obsidian.scan
    async scan(input?: z.input<InstanceType<typeof ObsidianScanAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianScanAction>['_input']>);
      const path = `/api/obsidian/scan`;
      const body = { "project": inp["project"], "project-name": inp["project-name"], "vault": inp["vault"], "out": inp["out"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianScanAction>['run']>>;
    },
    // action: obsidian.set
    async set(input?: z.input<InstanceType<typeof ObsidianSetAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianSetAction>['_input']>);
      const path = `/api/obsidian`;
      const body = { "pairs": inp["pairs"], "vault": inp["vault"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof ObsidianSetAction>['run']>>;
    },
    // action: obsidian.spec
    async spec(input?: z.input<InstanceType<typeof ObsidianSpecAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof ObsidianSpecAction>['_input']>);
      let path = `/api/obsidian/spec`;
      const q = new URLSearchParams();
      if (inp["doc"] !== undefined) q.set("doc", String(inp["doc"]));
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof ObsidianSpecAction>['run']>>;
    },
    // action: obsidian.promptGet
    async promptGet(input?: z.input<InstanceType<typeof PromptGetAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof PromptGetAction>['_input']>);
      let path = `/api/prompt`;
      const q = new URLSearchParams();
      if (inp["vault"] !== undefined) q.set("vault", String(inp["vault"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof PromptGetAction>['run']>>;
    },
    // action: settings.get
    async settingsGet() {
      const path = `/api/settings`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof GetSettingsAction>['run']>>;
    },
    // action: settings.set
    async settingsSet(input?: z.input<InstanceType<typeof SetSettingsAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof SetSettingsAction>['_input']>);
      const path = `/api/settings`;
      const body = { "pairs": inp["pairs"], "lang": inp["lang"], "theme": inp["theme"], "aiCommand": inp["aiCommand"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof SetSettingsAction>['run']>>;
    },
    // action: kb.add
    async add(input: z.input<InstanceType<typeof KbAddAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbAddAction>['_input']>);
      const path = `/api/kb/add`;
      const body = { "path": inp["path"], "model": inp["model"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof KbAddAction>['run']>>;
    },
    // action: kb.index
    async index(input?: z.input<InstanceType<typeof KbIndexAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbIndexAction>['_input']>);
      const path = `/api/kb/index`;
      const body = { "rebuild": inp["rebuild"], "model": inp["model"], "types": inp["types"], "root": inp["root"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof KbIndexAction>['run']>>;
    },
    // action: kb.list
    async list() {
      const path = `/api/kb/list`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof KbListAction>['run']>>;
    },
    // action: kb.query
    async query(input: z.input<InstanceType<typeof KbQueryAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbQueryAction>['_input']>);
      let path = `/api/kb/query`;
      const q = new URLSearchParams();
      if (inp["q"] !== undefined) q.set("q", String(inp["q"]));
      if (inp["limit"] !== undefined) q.set("limit", String(inp["limit"]));
      if (inp["preview"] !== undefined) q.set("preview", String(inp["preview"]));
      if (inp["root"] !== undefined) q.set("root", String(inp["root"]));
      if (inp["engine"] !== undefined) q.set("engine", String(inp["engine"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof KbQueryAction>['run']>>;
    },
    // action: kb.remove
    async remove(input: z.input<InstanceType<typeof KbRemoveAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbRemoveAction>['_input']>);
      const path = `/api/kb/remove`;
      const body = { "path": inp["path"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof KbRemoveAction>['run']>>;
    },
    // action: kb.status
    async status(input?: z.input<InstanceType<typeof KbStatusAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbStatusAction>['_input']>);
      let path = `/api/kb/status`;
      const q = new URLSearchParams();
      if (inp["root"] !== undefined) q.set("root", String(inp["root"]));
      const query = q.toString();
      if (query) path += (path.includes('?')) ? '&' + query : '?' + query;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof KbStatusAction>['run']>>;
    },
    // action: kb.watchStatus
    async watchStatus() {
      const path = `/api/kb/watch`;
      return (await transport.request("GET", path)) as Awaited<ReturnType<InstanceType<typeof KbWatchStatusAction>['run']>>;
    },
    // action: kb.watch
    async watch(input?: z.input<InstanceType<typeof KbWatchAction>['_input']>) {
      const inp = input ?? ({} as z.input<InstanceType<typeof KbWatchAction>['_input']>);
      const path = `/api/kb/watch`;
      const body = { "on": inp["on"], "debounceMs": inp["debounceMs"] };
      return (await transport.request("POST", path, body)) as Awaited<ReturnType<InstanceType<typeof KbWatchAction>['run']>>;
    },
  };
}
