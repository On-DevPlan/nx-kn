---
name: dev-kn
description: nx-kn 的开发者 skill（项目级，.claude/skills/dev-kn）——修改 nx-kn 的 TypeScript 源码、加 action/模块/路由/页面、调 CLI 与面板、排障、跑测试与发版时使用。触发词：开发 nx-kn、改 TS 代码、加 action、加模块、加页面、加路由、改面板、类型错误、排障、pnpm test、发版。运行面使用（启动面板、执行 CLI）请用主 skill `nx-kn`；本 skill 只管"改这个项目本身"。
---

# dev-kn — nx-kn 开发者指南

**代码是唯一真相**：本 skill 的路径与命令以仓库当前代码为准；改完代码后同步更新对应 ref。

## 路由（先看这里）

主文档只做路由，场景细节一律放 `references/`。新增主题时：先建
`references/<A|B|C><两位序号>-<主题>.md`，再在下面表格加一行。

| 代号 | 干什么时读 | 一句话 |
| --- | --- | --- |
| `A01` | 加页面 / 改导航 / 加一种版式 / 改面板路由 | 新建 `routes/<名>.ts` + `pages/<名>/index.tsx` 即完成登记，零全局改动 |
| `A02` | 加 action / 改 action 契约 | 一条 action 一个文件：内联 zod 契约 + `ActionBase<typeof input>` + `override run(ctx: ActionInput<this['_input']>)` |
| `A03` | 让一条 action 对 Dart 端暴露 | 声明 `output` → `pnpm gen:dart` → 契约与 Dart 包一起入库，`--check` 对账 |

## 序列约定

- **A 序列 = 关键操作流程**：拿命令照抄就能干（开发、测试、构建、发布、排障）
- **B 序列 = 关键设计与代码**：为什么这样设计、边界在哪、改哪里会牵动谁
- **C 序列 = 验证与发布**：改完怎么证明没坏、怎么构建与发版

## 项目事实（改代码前先确认）

- 架构：一条 action 同时派生 CLI 命令与 HTTP 路由；Web 上能做的，CLI 都能做
- **action 单一声明通道：@action 装饰器（zod schema 即契约）**：一条 action 一个文件
  `actions/<名>.ts`——类继承 `ActionBase<typeof input>`，**契约（zod schema）内联在
  本文件**，方法统一 `override async run(ctx: ActionInput<this['_input']>)`：
  入参类型由基类泛型推导（不手写 `z.output`），出参由实现推断（**实现即契约**）。
  **IoC 自动注册**：依赖经容器取（`this.deps.get<JsonStore>('store')`），
  action 类清单由 `pnpm gen:actions` 扫 `actions/` 目录生成，模块 `index.ts` 不手工
  列举——**加一条 action = 新建一个文件 + 跑一次 `pnpm gen`，index.ts 零改动**。
  `pnpm gen:api` 刷新前端 apiclient（新鲜度由 `tests/unit/api-client.test.mjs` 对账）。
  装载期自检：`:param ⊆ args`、http 两态（缺省 undefined 即报错，纯 CLI 写 `http: null`）。
  前端 action 调用一律走生成的 apiclient（`createApiClient({ request })`，
  request 适配 `api()`）。

- **每个输入字段必须带 `.describe()`**：字段描述同时喂 help 的「参数:」段、
  cli-tree 的字段说明、OpenAPI/Swagger 的参数 description、以及未来的 MCP
  inputSchema。漏写 → `tests/unit/field-descriptions.test.mjs` 当场红。
  **字段描述纪律 = MCP 通道的前置基础设施**。
- 命令（项目根执行）：
  - `pnpm dev` —— vite + 后端 tsx 直跑源码，改码即生效
  - `pnpm typecheck` —— 只跑类型检查
  - `pnpm test` —— 行数门禁 + lint（字符数限制）+ typecheck + build + smoke + unit
  - `pnpm check:lines` —— 单文件行数门禁（≤600 干净 / 601-800 必须登记 /
    >800 严禁；登记在 `scripts/line-lint-registry.json`，只许降不许升）
  - `pnpm start` —— 构建并启动服务与面板
- 代码地图（**前后端是两条目录线，不是同一个模块目录里的两半**）：
  - `src/runtime/` —— CLI / HTTP / 路由注册与参数校验；`types/` 是 action 与模块的类型契约
  - `src/core/` —— 存储（JsonStore 类）、路径、端口等通用能力（Node 侧）
  - `src/modules/<域>/` —— **后端**业务模块：
    `actions/<名>.ts`（**一条 action 一个文件**：@action 声明 + zod 契约 + 实现同文件，
    类继承 `ActionBase<typeof input>`）、`actions/_manifest.generated.ts`（codegen 收进
    本目录所有 action 类）、`index.ts`（只做装配）。
    **不包含任何 tsx**
  - `src/web/frontend/routes/` —— 路由声明：一条路由一个 `<名>.ts`（`contract.ts` 是公共契约，
    页面发现时被排除）
  - `src/web/frontend/pages/<名>/` —— 页面本体：`index.tsx`（组件，默认导出）+
    私有 `api.ts`（本页 action 调用收口）与 `components/<名>/index.tsx`（页面私有组件）
  - `src/web/frontend/components/<名>/index.tsx` —— 跨页面复用组件，**一组件一目录**
    （纯模型如 nav-model 也是这个形式；只有多个页面都用才放这里）
  - `src/web/frontend/assets/` —— 样式资产：`tokens.css`（设计变量，颜色一律引用 token）、
    `base.css`（原子类）、`shells.css`（版式）、`features.css`（页面专属样式）
  - `src/web/frontend/app/` —— 装配层：`pages.ts`（扫描 routes/ 自动发现）、`router.tsx`、
    `nav.ts`（导航计算）、`layouts.ts`（壳清单）、`shells/<名>/index.tsx`（布局壳）
  - `assets/nx-kn/` —— 随包分发的使用 skill（面向"用本项目"，不是"改本项目"）
  - `tests/` —— smoke 与 unit（`routes.test.mjs` 对账路由声明与页面目录；
    `api-client.test.mjs` 对账生成 apiclient 与 registry 的新鲜度）

## 约束

- **加一个页面 = 新建两个文件**，不需要改任何全局文件：
  `src/web/frontend/routes/<名>.ts`（路由声明）+ `src/web/frontend/pages/<名>/index.tsx`（组件）。
  路由由 `import.meta.glob` 自动发现，路由 id 就是文件名。详见 `references/A01-加一个页面.md`。
- **只改后端不需要动前端、只改前端不需要动后端**：两者唯一的连接点是 action 契约
  （`src/modules/*/index.ts` 声明、`runtime/types/` 定型）。页面通过 typed client 调 action，
  类型引用用 `import type`，禁止值导入 Node 侧。
- **前端不存"当前在哪一页"**：路由与 `searchParams` 就是状态。别往 store / localStorage
  里加"当前视图"这类字段——那是手写一个功能不全的 router。
- **样式写进 assets/**：颜色一律引用 `tokens.css` 的变量，不在 tsx 内联写死色值；
  页面专属样式进 `features.css`（分段注释），多个页面共用后升格进 `base.css`。
- **组件以 `components/<名>/index.tsx` 目录形式组织**：页面私有组件放
  `pages/<名>/components/<名>/`，跨页面复用放全局 `components/`；可复用逻辑优先抽成
  纯函数 / 纯模型（如 nav-model），可单测。

- **特殊版式 = 加一个壳目录**：`app/shells/<x>-shell/index.tsx` + `app/layouts.ts` 加一行，
  页面路由声明写 `layout: '<x>'`。既有页面零改动。
- **serve 端用类组织（OOP）**：action 类继承 `ActionBase`，依赖经 IoC 容器取
  （`this.deps.get('store')`），模块 index.ts 只做装配；无状态的纯函数保持模块级。
  action 装配层保持 @action 声明式——那是类型系统的基础，不要类化。
- 新增 action 必须同时声明 `cli` 与 `http`；确属纯 CLI（serve / help / version 这类）
  要显式写 `http: null`——**不写（undefined）会在装载期报错**（两态纪律：
  「有意不给面板入口」与「忘了写」在启动瞬间必须分得开）
- **别名**：一条命令要多个路径时写 `cli: [['events'], ['watch']]`（数组的数组）；
  usage/help 只用第一条主路径，别名在 `help <命令>` 的「别名:」行列出
- **尾部收参**：`restArg: '<字段名>'` 把剩余位置参数整组收进该字段
  （schema 里应是 `z.array(...)`），usage 渲染 `<字段名...>`
- **SSE 类动作**：`stream: true` 时 HTTP 侧把 req/res/url 经 `input.__raw` 透传、
  action 自己接管响应；CLI 侧同一条 run 按 `meta.transport` 分流（见 `platform/live.ts`）
- **变更通知标准**：store 写入即 `publish(topic)`（`core/events.ts`），面板经
  `/api/events`（SSE）收到后自行刷新——通知**不带业务 payload**。
  注意边界：总线是**进程内**的，CLI 写 store 时面板收不到通知
- **跨域**：默认放行全部；收紧用 `serve --allow-origin <来源>`。服务只绑 127.0.0.1，
  暴露到公网时真正的边界是隧道自身的访问控制
- **不要给"只是给面板拉个列表"的读接口硬凑 CLI 命令**：先想清楚它是不是该做成 action。
  纯展示数据（静态文案、前端路由推导出的清单）不需要 action。
- 类型契约优先改 `src/runtime/types/`，再改实现；不要让实现反推类型
- 动 CLI/HTTP 契约时同步 `tests/`，并确认 `routes` 输出一致
- 后端**不存页面清单**：`setting` 只保存"怎么摆"（分组 / 隐藏 / 顺序），不校验页面 id 存在性
- 与主 skill `nx-kn` 分工：`nx-kn` 管运行面，`dev-kn` 管开发面
