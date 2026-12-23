# A03 · 加一条对端暴露的 action（contract + Dart 客户端）

> 只在**跨语言客户端（Dart）需要这个能力**时读。纯 CLI / 纯面板能力不需要 `output`，
> 也就不会进契约——「不对外就不在契约里」是这套机制最省事的访问控制。

## 三件事

1. 在 action 上声明 `output`（**视图**，不是实现返回的全部字段）：

```ts
const output = z.object({
  status: z.string(),
  hits: z.array(z.object({
    path: z.string(),
    start: z.number().int(),   // int 与 number 在 Dart 是 int 与 num，改一个字符端侧就换类型
    score: z.number().nullable(),
  })),
});
```

2. 跑 `pnpm gen:dart`：写 `contract/contract.json` 与 `contract/dart/**`（两者都入库）。
3. 提交。`pnpm test` 里的 `gen:dart --check` 会把「声明改了没重新生成」当场判红。

## 三条纪律（违反会在生成期报错）

- `output` 必须是 `z.object({...})` 收口：端侧根类型得是个模型。
- 枚举取值必须是合法 Dart 标识符（生成器不做改名映射，改名会静默漂移）。
- 同名不同形的子模型直接抛错：说明该改字段名，别让生成器猜。

## 不进契约的 action

`stream`（SSE）、`httpFile`（下载）、`httpUpload`（上传）三类不是 req/resp 形状，
`buildContractSnapshot` 会自动跳过——它们没有可生成的方法。

## Dart 侧怎么用

生成包零依赖，传输层由调用方注入：

```dart
final api = NxKnClientApi((method, path, query, body) async {
  return myHttpClient.request(method, path, query: query, body: body); // 返回完整信封
});
final r = await api.query(q: '登录超时');
```

`contractHash` 常量与 `GET /api/contract` 的 `hash` 对不上 = 端侧跑在旧契约上。
