// 契约快照的**构建**（runtime 侧：这里才有 zod）。
// 数据形状与纯函数（stableStringify / hashOf / diffContracts）在 core/contract-types.ts。
import type { ZodBoundAction } from './action-decorator.js';
import { describeOutput } from './zod-bridge.js';
import {
  hashOf,
  type ContractAction,
  type ContractSnapshot,
} from '../core/contract-types.js';

function cliPathsOf(cli: ZodBoundAction['cli']): string[][] {
  const first = (cli as readonly unknown[])[0];
  return Array.isArray(first)
    ? (cli as readonly (readonly string[])[]).map((p) => [...p])
    : [[...(cli as readonly string[])]];
}

/**
 * 根模型名：action 类名去掉 `Action` 后缀 + `Output`。
 * 例：`KbQueryAction` → `KbQueryOutput`。
 */
export function rootModelNameOf(action: ZodBoundAction): string {
  return action.className.replace(/Action$/, '') + 'Output';
}

/**
 * 从注册表里的 zod action 构建快照。
 * 只收声明了 `output` 且可 JSON 描述的 action——不对外就不在契约里。
 */
export function buildContractSnapshot(
  actions: readonly ZodBoundAction[],
  meta: { app: string; version: string },
): ContractSnapshot {
  const picked: ContractAction[] = [];
  for (const a of actions) {
    if (!a.output) continue;
    // stream / 文件下载 / 字节上传不是 req/resp 契约，不进跨语言客户端
    if (a.stream || a.httpFile || a.httpUpload) continue;
    const out: ContractAction = {
      id: a.id,
      cli: cliPathsOf(a.cli),
      http: a.http ? `${a.http[0]} ${a.http[1]}` : null,
      input: a.fields,
      output: describeOutput(a.output, rootModelNameOf(a)),
    };
    if (a.summary) out.summary = a.summary;
    picked.push(out);
  }
  picked.sort((x, y) => x.id.localeCompare(y.id));

  return {
    app: meta.app,
    version: meta.version,
    hash: hashOf(meta.app, picked),
    actions: picked,
  };
}

export type { ContractAction, ContractSnapshot } from '../core/contract-types.js';
