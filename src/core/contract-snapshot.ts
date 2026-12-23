// 契约快照的发布格子：runtime 在装配完成后 publish，模块侧只读。
import type { ContractSnapshot } from './contract-types.js';

let current: ContractSnapshot | null = null;

/** 由 runtime/registry 在装配完成后调用（只保留最后一次写入）。 */
export function publishContractSnapshot(snapshot: ContractSnapshot): void {
  current = snapshot;
}

/** 当前契约快照；尚未发布时返回 null。 */
export function contractSnapshot(): ContractSnapshot | null {
  return current;
}

/** 契约指纹（未发布时为 null）：端侧启动自检、日志里打版本都用它。 */
export function contractHash(): string | null {
  return current?.hash ?? null;
}
