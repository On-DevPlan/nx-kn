# nx-kn

Obsidian 知识库检索（zg 引擎）

```bash
pnpm install
pnpm start    # 构建并启动面板
```

`nx-kn serve` 默认会打开浏览器；**端口被占时不会报错退出**：

- 占用者**就是本项目的面板** → 直接复用它（不重复起进程），并打开它；
- 占用者是别的服务 → 顺延到**下一个空闲端口**起自己的面板，并打开它。

`--no-open` 只关这一次；`NX_SERVE_NO_OPEN=1`（`true` / `yes` / `on` 同义）则是**所有 nx-xx 项目共用**的全局开关，设为真值后 `serve` 完全不开浏览器。

## 架构（v0.5：TS 前后端完全分离）

- 后端：`src/runtime/`（CLI / HTTP / 注册表）+ `src/core/`（存储、zg 驱动、zip…）
  + `src/modules/<域>/`（`actions/` 一条 action 一个文件，`base.ts`/`ops.ts` 是业务）
- 前端：`src/web/frontend/`（`routes/*.ts` 声明路由、`pages/<名>/index.tsx` 页面本体、
  `api/client.generated.ts` 是类型安全客户端）
- 三端同源：一条 `@action` 同时派生 CLI 命令、HTTP 路由与前端 typed client 方法
- 生成物入库、`pnpm test` 对账：`gen:actions`（清单）/ `gen:api`（apiclient + 命令树）/
  `gen:dart`（契约快照 + Dart 客户端）

```bash
pnpm dev        # tsx 直跑后端 + vite 前端热更新
pnpm test       # 行数/字符数门禁 + lint + typecheck + build + smoke + unit
pnpm gen:dart   # 改了对端暴露的 action 后重新生成 contract/ 与 Dart 包
```

### zg 是可选的

zg（zvec-grep）只负责「语义召回」。没装、或 `NX_KN_ZG=off` 时：

- `query` 自动回退**内置关键词检索**（`engine: "fallback"`），服务照常可用；
- `index` 明确报错（没有引擎就没有索引可建），不会静默跳过；
- obsidian / settings / skill 完全不受影响。

### Dart 客户端

`contract/contract.json` 是契约快照（`GET /api/contract` 回的就是它），
`contract/dart/` 是零依赖的 Dart 包（传输层由调用方注入）。声明了 `output` 的 action
才会进契约——不对外就不在契约里。

## 它是什么

把本机的若干 Obsidian vault 当成知识库，用 [zvec-grep](https://github.com/zvec-ai/zvec-grep)（CLI 名 `zg`）
做「精确 + 关键词 + 语义」混合检索。可以加多个目录，检索时逐库召回、
按融合分（RRF）合并成一张列表，每条标出所属库。本机工具：CLI 与 Web 面板共享同一份
action 声明（`src/modules/*/index.js`），一条命令三端同源——CLI、HTTP API、面板按钮不会分叉。


索引也可以**自动跟上**：`nx-kn watch` 常驻监听各库，笔记一变就自动跑增量索引；
`nx-kn serve` 起的面板里**默认已开**这道守护，面板上能看最近刷新、随手开关。

散落的东西另有去处：**nx-sk 的 sk-needdo skill**——把混乱输入丢给 agent，它会发现或建立一个匹配的栏目、自动设计字段字典、把每条填进对应条目；md 字段里的 `- [ ]` 任务清单在面板里点击即勾选、写回。安装：`nx-sk skill install sk-needdo`。

## 上手

```bash
npm install -g @zvec/zvec-grep        # 召回引擎（需 Node ≥ 22）
nx-kn kb add D:\Obsidian Vault        # 加一个知识库（可加多个，写进 store.json）
nx-kn kb list                         # 看有哪些库
nx-kn index                           # 建索引（默认增量、只收 md；每个库一份）
nx-kn query "登录页为什么提示超时"      # 跨全部库检索
nx-kn status                          # 各库的索引状态 / 生效模型 / 覆盖度
```

`query` 的输出带一段归属头（每个库的根 + 库名）；多库时命中带 `[库名]` 前缀，
agent 拿到后可以拼出绝对路径去读全文。`--json` 给结构化 `hits[]`
（`path / start / end / heading / snippet / matchedBy / score / vault / vaultName`）。

`index` 不带 `--rebuild` 就是**增量**（zg 默认行为：只嵌入新增/改动的文件）；
只有换 embedding 模型才需要 `--rebuild`。面板上也分成「更新索引」与「重建索引」两个按钮。

把混乱输入丢给 sk-needdo 即可（见上）。

## 修 Obsidian 双链

给 vault 补全未解析的 `[[双链]]`——**扫描、生成 frontmatter、校验都在 nx-kn 里**
（原先是 skill 自带的三个 Python 脚本，现在收进命令）：

```bash
nx-kn obsidian set vault="D:\Obsidian Vault"     # 告诉它你的库在哪
nx-kn obsidian scan --json                       # 扫出所有未解析双链
nx-kn obsidian frontmatter --source 日常/foo.md --link "xxx"   # 生成 frontmatter YAML 段
nx-kn obsidian check --snapshot snap.json        # 写笔记前存快照
nx-kn obsidian check --snapshot-before snap.json --new-file 日常/新笔记.md   # 写完差分
nx-kn obsidian check --new-file 日常/新笔记.md --link "xxx"   # 写完验收（免快照）：一条命令给 passed + 收敛结论
```

红链的实际写入只走**自定义 AI 命令**（`settings.aiCommand`，面板「AI 修复红链」/ `obsidian ai-stream`），
不再提供脚本批量修复命令或面板修复按钮。

**项目域提问（项目解读模式）**有一条专门的位置入口——定位 / 首次初始化
`<vault>/projects/<项目名>/Base-<项目名>.md`，把提问清洗后以 `[[…]]` 追加到根文档末尾
（幂等），并返回标准 9 步要用的全部定位信息；答案笔记写到它给的 `note.path`，
**除根文档外不创建任何文档树 / 索引 / 清单**：

```bash
nx-kn obsidian ask --project <项目根> --question "这是框架是什么"
nx-kn obsidian ask --project <项目根>            # 不带提问 = 仅初始化根文档
nx-kn obsidian ask --project <项目根> --question "…" --source "日常/我的笔记.md"   # 核对出处那篇里的双链
```

**内容规范不在工具里**——笔记怎么写由你自己在 vault 里维护，登记一条路径即可：

```bash
nx-kn obsidian set docs.content=nx-kn/base-content.md    # 登记（key 可自定，可登记多条）
nx-kn obsidian spec                                      # 列清单：key + 路径 + 是否存在
nx-kn obsidian spec --doc content                        # 直接输出那份规范的全文
```

配套的 `kn-obsidian-repair-unresolved-links` skill 是一份 SOP（`SKILL.md` + `references/`，
脚本都收进了 nx-kn 命令）：它讲清 9 步流程和每个流程点该调哪条 nx-kn 命令，规范按需从 vault 取。
不必安装 skill——`prompt get` 会输出精简版提示词（流程与要求一屏讲清）+ 知识库根现算上下文：

```bash
nx-kn prompt get     # 精简提示词（流程/要求）+ 基于知识库根现算的红链/目标/frontmatter/写后验收命令
```

远程执行只要一条命令：

```bash
claude --dangerously-skip-permissions -p "nx-kn是一个CLI 立刻执行 nx-kn prompt get 获得里面提示词 然后按照SOP进行执行"
```

新笔记按 RPress 文件夹语法落盘：出处 `A.md` 的 `[[bbb]]` → 建 `A/` 目录 + `A/bbb.md`。

> 扫未解析双链优先用 `obsidian` 命令行（它与 Obsidian 实际解析最接近），
> 不可用时自动回退内置解析；输出里的 `via` 字段标明这次用的是哪个。
> 注意本机 `PATH` 上的 `obsidian` 往往是**图形界面本体**——nx-kn 会识别并跳过它，
> 免得每次扫描都把 Obsidian 弹起来。

## 结构

```
src/
├─ core/      基础设施：paths（参数化中心）/ errors / store（JSON 持久化）/ zg（召回引擎驱动）/ web（HTML→markdown 等纯函数）/ watch（文件监听基元）/ obsidian-links（双链解析）/ obsidian-cli（obsidian 命令行驱动）/ open
├─ modules/   功能域，各含 index.js（action 声明）+ service.js（业务）+ view.jsx（面板）
│   ├─ home/       示例域（读路径）
│   ├─ settings/   示例域（写路径：面板表单 → POST → mutateStore → CLI 同源可读）
│   ├─ obsidian/   Obsidian 域：vault 选择 / 目录树 / 正文 CRUD / 附件 / 红链扫描 / AI 触发；vault 定位与 spec 登记同域
│   ├─ kb/         知识库域：kb add / kb remove / kb list + index / query / status + watch（守护）
├─ runtime/   装配：registry（action 汇合）/ cli / api / server / spec
└─ web/       React 面板壳（vite 构建，产物被零依赖 node:http 服务）
docs/
└─ plan/      计划文档与「计划 ↔ 实现」对账记录
```

模块之间禁止互相依赖（eslint 枚举式禁列 + 一致性测试强制），共享逻辑下沉 `core/`。

## 加一个功能域要碰哪几处

以 `kb` 域为例（A07 闭环清单），漏掉带 ❗ 的几处**不会报错**，只会静默失效：

| # | 落点 | 漏了会怎样 |
| --- | --- | --- |
| 1 | `src/modules/<域>/{service,index,view}` | 功能不存在 |
| 2 | `src/runtime/registry.js` 的 `MODULES` | 模块整个不生效（一致性测试会红） |
| 3 | `src/web/frontend/registry.js` 的 `VIEWS` | 面板少一个 tab（一致性测试会红） |
| 4 | `src/index.js` 的 `export * as <域>` | 库用方拿不到 service（`consistency.test.mjs` 断言：导出或用白名单说明） |
| 5 | `eslint.config.js` 的 files + group 禁列 | 模块互依规则对它失效 ❗**无断言** |
| 6 | `tests/unit/*`（纯逻辑）、`tests/smoke.mjs`（只读路径） | 端到端坏了没人知道 |
| 7 | `assets/nx-kn/`（SKILL.md + references） | agent 永远不知道这条命令存在 ❗**单向断言** |
| 8 | `README.md` / `CHANGELOG.md` | 文档与实际脱节 |

纯逻辑（如 zg 输出解析）必须下沉到 `core/` 并配单测，否则 CI 上跑不到。


## 开发

```bash
pnpm dev            # vite + serve 双进程，一个 ctrl-c 一起退
pnpm test           # 快检：lint + build + smoke + unit（秒级，不需要 zg）
pnpm logo           # 手动重出 logo（svg + png + ico 全套）
```

运行时依赖只有 `react` / `react-dom`（面板）；
zg 是外部引擎，通过 npm 全局安装，不在本包依赖里。

## 发版

tag 幂等 + npm provenance 见 `.github/workflows/npm-publish.yml`：推 tag 到 main，
CI 自动构建、测试、`npm publish --provenance`（需要 `NPM_TOKEN` secret）。
