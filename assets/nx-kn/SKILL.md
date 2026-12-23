---
name: nx-kn
description: 当需要检索本机 Obsidian 知识库（笔记全文 / 语义搜索）、建立或更新索引、增减知识库目录、查看索引状态，把 vault 之外的**文档站**抓下来入知识库，或把**本地目录**（如 Obsidian vault）整理入库时使用。触发词：知识库、笔记、检索、搜索、召回、Obsidian、vault、索引、query、index、多个库、添加目录、抓取文档站、爬虫、资料采集、crawl、离线文档、抓取引擎、skill-seekers、本地目录、整理、整理入库。不适用：需要 LLM 问答或摘要（本工具只召回、不生成）。注意：采集与整理默认使用外部引擎 Skill Seekers（需本机 Python 3.10+ 与 uv），离线或纯静态场景可加 `--engine node` 改用内置引擎（仅文档站源；本地目录源只支持 skill-seekers）。
---

# nx-kn

一句话：把本机的**若干** Obsidian vault 当成知识库，用 zg（zvec-grep）做「精确 + 关键词 + 语义」
三路混合检索，跨库结果按融合分合并成一张列表，带所属库名 + 库内相对路径 + 行号；
CLI 与 Web 面板共享同一份 action 声明。需要时还能把**文档站抓下来**清洗成 markdown、
当作一个知识库一起检索。

- 项目根（安装时注入，固定值）：`{{PROJECT_ROOT}}`
- 召回引擎 **zg 是可选的**：装了就用（精确 + 关键词 + 语义三路），没装/被 `NX_KN_ZG=off`
  关掉时 `query` 自动回退内置关键词检索——服务照常可用，只是没有语义召回。

## 核心不变量（违反会怎样）

1. **一条 action 定义，三端同时暴露**——在 `src/modules/<域>/actions/*.ts` 里同时声明
   `cli` 路径与 `http` 路由。漏了 http 面板就没有这个操作；漏了 cli 则启动时
   registry 自检直接报错（「Web 操作必须有 CLI 等价」）。
2. **失败抛错，业务结果返回 `{status}`**——「还没建索引」这类可决策的情形
   返回 `{ needIndex: true }` 而不是抛错，面板要拿它渲染引导。
3. **索引归 zg 所有**——nx-kn 只调 zg、不碰 `.zvec-grep/` 里的文件；
   zg 的 provider key 存在 `~/.zvec-grep/config.json`，nx-kn 不存储、不回显、不转发。
   `kb remove` 只解除登记，**不删**磁盘上的索引。
4. **多库是「多个索引 + 一次合并」，不是「一个大索引」**——zg 的索引按 workspace 根
   组织（`<root>/.zvec-grep/`），两个 vault 天然是两个索引、可以有两个不同模型。
   因此：查询是逐库召回后按 score 合并，命中**必须**带上所属库名（只给相对路径
   无法定位到磁盘文件），且某个库召回失败不能拖垮整次查询。
5. **采集产物是普通 markdown 目录，不是特殊数据源**——`nx-kn crawl run` 把文档站
   清洗成 `<数据目录>/sources/<名>/**/*.md`，然后**当作一个知识库登记**。
   于是索引 / 检索 / 增量 / 多库合并全部复用 kb 域，采集只负责「URL → 干净 markdown」。
   抓完还要跑一次 `nx-kn index` 才进索引。
   **两条引擎在做同一件事**（`--engine` 选）：默认 `skill-seekers`（外部进程，抓取与分类
   全交给它，需本机 Python 3.10+ 与 uv），可切 `node`（内置纯 Node，零额外依赖，只收静态
   HTML）。引擎差异**只到落盘为止**——两者产出的都是同一形状的 markdown 目录，后续共用。
   **本地目录也是合法采集源**（`crawl add <存在的目录路径>`，典型是 Obsidian vault）：
   语义是「整理」而非「抓取」，引擎只有 skill-seekers 一条路（`--engine node` 在
   add 与 run 两处都会被拒绝），产物同样落 `sources/<名>/` 并自动登记为知识库——
   原始目录只读不写。
6. **守护不自己实现增量，只挑时机**——`watch` 复用 `index` 那条路（zg 的 `index` 本就是
   增量），它唯一的本职是「在笔记变了的时候把索引叫起来」。守护**逐个目录**挂 watcher，
   排除目录（`.obsidian/` 本机 325 篇 md、`.zvec-grep/` 自己写盘）**根本不进监听范围**
   ——这样既不会「索引写盘 → 触发 → 再索引」自激成环，也避开了 Linux 上递归 watch 会走进
   `.zvec-grep/`、撞上索引重建的目录而抛 ENOENT 把守护进程打崩的坑（真实事故）。
   守护失败**不退出**：索引出错与监听出错都只记进状态，下一笔改动照常处理。

## 命令速查

| 命令 | 说明 |
| --- | --- |
| `nx-kn kb add <vault路径> [--model M]` | 把一个 vault 加进知识库列表（按绝对路径去重；可加多个）。`kb use` 是同义别名 |
| `nx-kn kb remove <vault路径>` | 从列表移除（只解除登记，不删索引；要删索引跑 `zg index <路径> --drop`） |
| `nx-kn kb list` | 列出各库的笔记数 / 索引状态 / 生效模型 |
| `nx-kn index [--rebuild] [--model M] [--types md,txt] [--root 路径]` | 对**全部库**建 / 增索引（默认只收 md）；不带 `--rebuild` 即**增量**；**换模型必须叠加 `--rebuild`**。**需要 zg**：zg 不可用时明确报错（query 仍可用回退引擎） |
| `nx-kn query "<问句>" [--limit N] [--preview none\|short\|full] [--root 路径] [--engine auto\|zg\|fallback]` | 跨全部库混合检索，按融合分合并；输出 `[库名] 相对路径:行号` + 片段。**zg 没装/被 `NX_KN_ZG=off` 关掉时自动回退内置关键词检索**（结果 `engine: "fallback"`，只有字面命中） |
| `nx-kn status` | zg 可用性 / 各库笔记数 / 索引覆盖度 / 生效模型 |
| `nx-kn contract` | 契约快照：带 `output` 的 action + 指纹（端侧据此对账自己是不是旧契约）；`GET /api/contract` |
| `nx-kn crawl add <url或本地目录> [--name N] [--engine E] [--enhance-level 0-3] [--agent A] [--match glob] [--max N]` | 登记一个**文档站或本地目录**采集源（只登记不抓不整理）。`E` = `skill-seekers`（默认，外部引擎）或 `node`（内置，仅文档站源）；本地目录源只支持 `skill-seekers` |
| `nx-kn crawl run [--name N] [--engine E] [--rebuild]` | 抓取并清洗成 markdown；默认增量（内容未变的页面不重写）。`--engine` 可临时覆盖源上存的引擎 |
| `nx-kn crawl list` | 采集源列表 + 上次抓取时间 / 页数 / 失败数 |
| `nx-kn crawl remove <name> [--purge]` | 解登记（默认保留抓下来的文件与知识库登记；`--purge` 连目录一起删） |
| `nx-kn pipeline [目录\|URL\|源名] [--rebuild]` | **一键流水线**：抓取 → 更新索引两步串联（前后关系不是选择关系）。**给目录就直接抓取该目录**——未登记自动登记，已登记复用现源（重复提供同目录 = 增量重跑）。抓取失败不阻断索引；跑完即可 `query` |
| `nx-kn watch [--debounce ms]` | **守护**：常驻监听各库，笔记一变就自动增量索引（Ctrl+C 停）。改完笔记要立刻搜到就用它 |
| `nx-kn watch status` | 守护状态：是否在跑、监听哪些库、最近刷新记录 |
| `nx-kn serve [--port N] [--no-open] [--no-watch]` | 启动 Web 面板（**默认带守护**；`--no-watch` 关掉，面板上也有开关）。端口被占时：占用者**就是本面板**就复用并打开它，占用者是别的服务就顺延到下一个空闲端口再打开；`--no-open` 或 `NX_SERVE_NO_OPEN=1` 不开浏览器 |
| `nx-kn routes` | CLI 命令 ↔ HTTP 路由对照表（agent 摸底从这里开始） |
| `nx-kn help [topic]` | 帮助；`help --json` 输出可解析命令表 |
| `nx-kn health` | 自检 |
| `nx-kn settings get` / `set k=v...` | 读写设置（白名单外的键被拒绝） |
| `nx-kn obsidian get` | 读 obsidian 配置与解析结果（vault 来源、规范文档登记表、文档存在性） |
| `nx-kn obsidian set k=v...` | 写 obsidian 配置：`vault=<绝对路径>` / `docs.<key>=<相对vault根的路径>`（空值=注销该登记项；白名单外的键被拒绝） |
| `nx-kn obsidian spec [--doc <key>]` | 不给 `--doc` 列出规范文档登记项；给了 `--doc` **直接输出该文档全文**——skill 靠它拿「内容要求」，不用自己找路径 |
| `nx-kn obsidian projects` | 列出 vault 里 `projects/` 下的项目树：每个项目的文档清单（文件名 + H1 标题）、篇数、`Base-<项目名>.md` 是否就位、代码库绑定（读 Base frontmatter 的 `project:`，无根文档/无绑定行都是 null）、未解析链接数、最近更新。只读，**不创建任何文件**（根文档只由 `ask` 建） |
| `nx-kn obsidian export --name <项目名>[,<名>…] [--out <zip>]` | 把一个或多个项目导出成 zip（`--all` 导出全部，与 `--name` 互斥）。包里是 `manifest.json` + `projects/<名>/…`：项目名 / `project` 绑定 / 逐文件 sha256；**不含 zg 索引**（它绑死绝对路径与 embedding 维度）。`--out` 是「写到哪」：给了就落盘（相对路径按当前工作目录解析）；**CLI 不给就落在当前目录**，名字 `kn-<项目\|all>-<时间戳>.zip`，命令会打出完整路径（同名已存在时加 `-2` 后缀，不覆盖既有包）；**面板里留空 = 包直接回给浏览器下载**（同一个命名规则） |
| `nx-kn obsidian import --file <zip> [--force] [--dry-run] [--project-path <绝对路径>]` | 从 zip 导入项目到当前 vault。以 manifest 为准逐文件校验 sha256，包内多余条目忽略；同名项目**默认拒绝**，`--force` 覆盖并先整目录备份到数据目录 `backup/`；`--project-path` 只改写 Base 的 `project:` 绑定（换机器迁移用，目录必须存在）；`--dry-run` 只规划不写盘。校验全部通过才动盘，导入后索引要重建（`kb index`）。面板支持**拖拽 zip**：浏览器只交得出字节拿不到路径，路由层把它落成临时文件后走同一条导入逻辑，请求结束即删；回显的是原始文件名，不是临时路径 |
| `nx-kn obsidian read --file <相对路径> [--from N] [--to N]` | 读一篇 vault 笔记的内容（与 scan 同一条解码链，GBK/BOM 免乱码；行区间 1 起含端点，行号可直接用于「文件:行号」引用；越界/非整数报错不 clamp） |
| `nx-kn obsidian scan [--project <项目根>] [--project-name <目录名>]` | 扫未解析双链（`--project` 只扫该项目目录，多项目并发互不干扰；不带则扫全库；输出里的 `via` 标明实际来源）。项目名三级解析：`--project-name` → 已有 `Base-*.md` 的 `project:` 绑定 → package.json/Cargo.toml/pyproject.toml/目录名推导，输出 `projectNameSource` 标明来源 |
| `nx-kn obsidian frontmatter --link <文本> [--source <文件>] [--locate] [--spec <key>[,<key>…]] [--project <项目根>]` | 生成新笔记的 frontmatter YAML 段（creatime / tags / bklink，传 `--spec` 再多一段 `spec:` 规范文档链接），可直接当 Write content 开头；`--spec` 的 key 须先 `obsidian set docs.<key>=<相对路径>` 登记，未登记/文件缺失报错；`--project` 把文档绑到某个代码库（项目解读模式） |
| `nx-kn obsidian check --snapshot <文件>` / `--snapshot-before <文件> --new-file <相对路径>` [--project <项目根>] [--project-name <目录名>] | 校验新笔记有没有引入新的未解析双链（`passed` 字段是判断依据，不是退出码；`--project` 只算该项目目录下的；`--project-name` 与 scan 用同一个名字） |
| `nx-kn skill install [name] [--to 目录] [--force]` | 把用法装给本机 agent（默认 `~/.claude/skills`；无 [name] 装默认 skill） |
| `nx-kn skill install --group=<key> [--to 目录] [--force]` | 一键装某个 group（来自 `assets/groups.json`；与 [name] 互斥） |
| `nx-kn skill list` | 列出可装的 skill + group（含默认 install 标记；`groups.json` 缺失时降级到目录扫描） |
| `nx-kn skill groups` | 列出可装的 group（key + skill 名列表 + summary） |
| `nx-kn skill get [name] [ref]` | 导出 skill 上下文（正文 + 安装状态；不读本机 skill 目录的外部 agent 用它） |
| 任何命令 + `--json` | 机器可读输出（agent 模式） |
| 任何命令 + `--store <path>` | 本次运行覆盖存储路径（测试防污染必用） |

`--root <路径>` 是「这次只看这一个目录」，用于探路；它不需要事先 `kb add`，
也不会改动库列表。

## 检索结果怎么读（agent 必读）

- 输出头 `[nx-kn 知识库召回]` 列出参与检索的**每个库的根目录**
- 多库时命中带 `[库名]` 前缀，**读全文必须拼那个库的根**：`<该库的根>/<相对路径>`，
  行号区间即 `:<起>-<止>`（拼错库根是最容易犯的错，所以库名和路径在同一行）
- `matchedBy` 说明命中来源：`fts`（关键词/倒排）、`vector`（语义相似）、`rg`（精确匹配）；
  同时出现即两路都命中，通常更可信
- `score` 是 zg 的融合分（RRF，由排名派生），**跨库可比**——它决定多库合并后的顺序
- 末尾 `results:` / `background_refresh:` 是运行时状态行，不是命中内容
- 结果是**一条融合后的排序列表**（内部固定加 `--fuse`）：长问句不会被拆成多组重复返回
- 某个库目录不存在或召回失败时，结果里会出现「跳过 […]」而**不是**整体报错
- `--json` 下的结构：`hits[]` 每项含 `path / start / end / heading / headingLevel /
  snippet / matchedBy / score / vault / vaultName`；另有 `searched[]` 与 `skipped[]`

## agent 典型会话

**冷启动（还没有任何库、也没索引）——除装引擎外，全程不需要用户手动操作：**

1. `nx-kn status --json` —— 先看现场：`zg.installed` / `configured` / 每个库的 `indexed`
   - `zg.installed=false` → **不阻塞**：`query` 会自动回退内置关键词检索。想要语义召回才装
     `npm install -g @zvec/zvec-grep`（Node ≥ 22）
   - `configured=false` → 手里还没有库，照第 2 步加一个
2. `nx-kn kb add "<vault绝对路径>" --json` —— 登记目录。可多次添加，检索时一起搜
3. `nx-kn index --json` —— 建索引（**需要 zg**）。**不用给 `--model`**：会自动落到内置默认
   （本地离线模型），干净机器上也能一次跑通。要换模型才加 `--model M`，
   已建索引换模型必须叠加 `--rebuild`
4. `nx-kn query "问题" --json` —— 取 `hits[]`。每条都带 `vault`（哪个库）、
   `path`（库内相对路径）、`start`/`end`（行号）、`score`
5. 读原文：把 `<hits[i].vault>/<hits[i].path>` 拼起来，取第 `start`–`end` 行

**日常（索引已建）：**

- 新写了笔记 → `nx-kn index`（增量，**别加 `--rebuild`**，旧向量会原样保留）
- 出错时读 `error` 字段：带「用法:」前缀 = 参数问题；
  `EXTERNAL` = zg 调用失败（多半是没装）

**默认模型可被环境变量顶替**：`NX_KN_EMBEDDING=local/potion-code-16m-v2` 会改写
「没显式指定时用哪个模型」——CI、内网、或者只想快跑一遍时用得上。
它压不过 `--model`，也压不过已建索引里锁定的模型（换模型是显式动作，不该被偷袭）。

## 资料采集（把文档站或本地目录变成知识库）

需要「离线查某个文档站 / 网页资料」时，先抓再检索。**全程不需要用户手动操作**：

1. `nx-kn crawl add <文档站地址> --name <名> --json` —— 登记采集源（只登记，不联网）
   - 可选 `--match '/guide/**'` 只抓一段路径、`--max <n>` 改页数上限（默认 200）
   - 省略 `--name` 时从地址推导（`vitepress.dev/guide` → `vitepress-dev-guide`）
2. `nx-kn crawl run --name <名> --json` —— 抓取并清洗成 markdown。
   取 `results[].via`（`sitemap` / `bfs`）、`changes`（added/updated/unchanged）、`failed`
3. `nx-kn index --json` —— 抓下来的目录已**自动登记为知识库**，直接建索引即可
   （也可 `--root <results[].dir>` 只给这一个建）
4. `nx-kn query "问题" --json` —— 与本地 vault 一起被检索，命中带来源库名

需要「把本地目录（如 Obsidian vault）整理成结构化 markdown 入库」时，同一条命令：

1. `nx-kn crawl add <目录绝对路径> --name <名> --json` —— 磁盘上存在的目录即本地源
   （`kind: local`），引擎只支持 skill-seekers；原始目录**只读不写**，
   产物落在 `sources/<名>/` 并自动登记为知识库
2. 之后与文档站完全一致：`crawl run` → `index` → `query`
   （懒办法：`nx-kn pipeline <目录> --json` 一条命令把登记 → 整理 → 索引全部串完；
   已登记过的目录再传同一条命令，只会增量重跑，不会重复登记）

要点：

- **默认引擎是外部 `skill-seekers`**（需本机 Python 3.10+ 或 uv；PATH 上没有就经
  `uvx` 免安装拉起，首次联网拉约 50 MB）。**机器上没有 Python / 要离线抓取时加
  `--engine node`** 用内置纯 Node 引擎——`crawl add` 与 `crawl run` 都接受该开关，
  前者把引擎存进源，后者只临时覆盖
- 引擎起不来时**直接报错并给两条出路**（装它 / `--engine node`），绝不静默换引擎
- **静态 HTML 站才支持**：优先 sitemap，回退同域 BFS；只抓同源；串行 + 节流（node 引擎）
- **增量靠内容哈希**：`crawl run` 重跑时内容没变的页面不写盘，后续索引如实报 `unchanged`
- 抓取范围（`--match` / `--max`）在 `crawl add` 时定；要改就 `crawl remove` 后重新 `crawl add`
- 删数据用 `nx-kn crawl remove <名> --purge`（不带 `--purge` 只解登记，文件留着）

## 收件箱（混乱输入 → 沉淀到栏目）

nx-kn 不再维护混乱输入的「收件箱」域——它已迁到 **nx-sk 的 sk-needdo skill**。
把一段杂乱文字 / 一堆链接 / 几份 PDF·DOCX 丢给 sk-needdo：

1. agent 会发现或建立匹配的栏目（section），设计字段字典
2. 把每条输入按字段填进对应的条目
3. md 字段的任务清单（`- [ ]` 语法）在 nx-sk 面板里**点击即勾选、写回**


## 守护（让索引随笔记自动更新）

不想每次改完笔记都记得手动跑一次 `nx-kn index`：

- `nx-kn watch` —— 前台常驻，监听**所有**已登记库；改了哪个库就只对那个库跑增量索引。Ctrl+C 停
- `nx-kn serve` —— 面板进程内**默认**已开守护；面板「守护」一栏能看到最近刷新时间与开关
  （不想默认开就加 `--no-watch`）
- `nx-kn watch status` —— 查当前守护状态与最近刷新记录

要点：

- 只认 `.md`；`.obsidian/`、`.trash/`、`.zvec-grep/` 整棵不看——**这些目录根本不挂 watcher**，
  不是「挂上再把事件丢掉」（`.obsidian/` 是本机最吵的目录，有 325 篇 md；`.zvec-grep/` 是我们
  自己的索引目录，进去既会「索引写盘 → 触发 → 再索引」自激成环，又会在索引重建目录时抛
  ENOENT 把守护打崩）
- **防抖**默认 1.5s：一次保存连发的多个事件合并成一批，不会触发多次索引
  （`NX_KN_WATCH_DEBOUNCE_MS` 可调，测试用）
- 同一库**串行、不重入**；索引期间来的改动合并到下一轮（只补一轮，不是排 N 次）
- 只做「**触发**」——索引本身走的还是 `nx-kn index` 那条路，模型选择 / 增量规则 / `--rebuild` 一字不差
- 守护状态在**进程内**：CLI 的 `watch` 与面板上的守护互不可见（各看各的进程）
- 索引失败不会让守护退出：错误记进状态，下一笔改动照常处理

## 什么时候不用

- 需要多用户 / 远程部署（这是本机单用户工具）
- 需要 LLM 问答、摘要、改写（本工具只做召回）
- 需要 wikilink / backlink 关系图谱（不在范围内）
- 需要跨库**去重/合并同一篇笔记**：唯一被自动处理的是「抓取产物 ←→ 它的源目录」这一种
  （见「数据与存储」里的 `origin` / `standby`）；两库**互为父子目录**这类嵌套仍会各收一次
- 需要抓**需要登录 / 验证码 / 靠 JS 渲染**的站点（采集只处理静态 HTML）
- 需要开机自启 / 系统服务形态的守护（`nx-kn watch` 是前台进程，`serve` 的守护随面板进程存在）

## 数据与存储

- 状态存 `~/.nx-kn/store.json`，原子写；环境变量 `NX_KN_STORE` 可覆盖路径
- 知识库列表在 `kb.vaults[]`，每项是 `{ path, name, model, addedAt, origin }`——
  模型是**每库一个**（旧版的全局单值会在读取时自动迁移成列表）
- `origin` 记的是这条记录谁写进来的：`"crawl"` = 抓取完成后自动登记，`"user"` = 手动
  `kb add`，`null` = 历史数据未记录。**只有非 `"user"` 的库可能被「与源库重叠」规则排除**
- **重叠规则**：`crawl run` 的产物目录若与它的**源目录**同时登记（典型是本地目录源 =
  一个已登记的 Obsidian vault），产物默认**不参与检索**——否则同一篇笔记出两条命中、
  各占一个 `--limit` 名额。判据是确定的谱系（产物目录 = `sources/<源名>`，源目录 = 源的
  `url`），不靠内容相似度猜。被排除的库在 `kb list` 标 `【未参与检索】`、在 `query` 的
  `skipped[]` 里单列（`standby: true`）、在 `status` 的 `totals.standby` 计数。
  要启用它跑 `kb add <产物路径>`（一次即生效）；只想临时搜它用 `--root <产物路径>`
- 采集源在 `crawl.sources[]`（与 `kb.vaults` **分列**）；抓下来的 markdown 落在
  `<数据目录>/sources/<源名>/**/*.md`，每页一个 `.md`（带 `source` / `title` / `fetchedAt` frontmatter）；
  增量清单是各源目录内的 `.nx-kn-crawl.json`（`url → { file, hash }`）
- `sources/` 跟着 store 走（同一个数据目录），所以 `NX_KN_STORE` / `--store` 一次搬动全部数据
- 环境变量 `NX_KN_VAULT` 可临时指定「只看这一个目录」（不落盘、不改列表）
- obsidian 域配置在 `obsidian{}`：`vault`（绝对路径）/ `docs{}`（**登记表**：key → 相对 vault 根的
  路径，如 `content` → `nx-kn/base-content.md`）。这些文档是**内容规范**（笔记怎么写），
  由用户自己在 vault 里维护、可随时改；`kn-obsidian-repair-unresolved-links` skill 运行时用
  `nx-kn obsidian spec --doc <key>` 取它们的全文——**改规范不用重装 skill**
- vault 解析链：`--vault` 参数 > `store.obsidian.vault` > 环境变量 `NX_OBSIDIAN_VAULT` >
  第一个含 `.obsidian/` 的 `kb.vaults[]` 登记库 > 从当前目录沿父目录找 `.obsidian`。
  **兜底只在「未设置」时发生**：设了却指错地方会如实报「目录不存在」，不会悄悄换成另一个库
- 环境变量 `NX_KN_CRAWL_DELAY_MS` 改抓取间隔（默认 300ms）
- 索引落在各库自己的 `<vault>/.zvec-grep/`（zg 拥有；删掉它 = 那个库回到未索引状态）
- 删除数据 = 删 store.json（无隐藏状态）

## references

- `00-design.md` —— 架构与不变量的完整阐述（改动核心代码前必读）
- `10-knowledge-base.md` —— 知识库检索域：多库管理、收录范围、模型切换、结果格式与排障
- `20-external-collection.md` —— 外部资料采集域：抓取范围与礼貌、清洗规则、增量判定、落盘布局与排障
