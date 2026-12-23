// AUTO-GENERATED —— 由 scripts/gen-actions.mjs 生成，勿手改。
//
// 收录本目录下所有继承 ActionBase 的类。**加一条 action = 新建一个文件 +
// 跑 `pnpm gen`**；模块的 index.ts 不需要改。
// 新鲜度由 tests/unit/action-registry.test.mjs 对账。

import type { ActionBase } from '../../../runtime/action-base.js';
import type { Container } from '../../../runtime/container.js';
import { ObsidianAskAction } from './obsidian-ask.js';
import { ObsidianCheckAction } from './obsidian-check.js';
import { ObsidianExportAction } from './obsidian-export.js';
import { ObsidianFrontmatterAction } from './obsidian-frontmatter.js';
import { ObsidianGetAction } from './obsidian-get.js';
import { ObsidianImportAction } from './obsidian-import.js';
import { ObsidianProjectsAction } from './obsidian-projects.js';
import { ObsidianReadAction } from './obsidian-read.js';
import { ObsidianScanAction } from './obsidian-scan.js';
import { ObsidianSetAction } from './obsidian-set.js';
import { ObsidianSpecAction } from './obsidian-spec.js';

/** 本模块的全部 action 类（容器按这个顺序建实例）。 */
export const ACTIONS: readonly (new (deps: Container) => ActionBase)[] = [
  ObsidianAskAction,
  ObsidianCheckAction,
  ObsidianExportAction,
  ObsidianFrontmatterAction,
  ObsidianGetAction,
  ObsidianImportAction,
  ObsidianProjectsAction,
  ObsidianReadAction,
  ObsidianScanAction,
  ObsidianSetAction,
  ObsidianSpecAction,
];

// 再导出类本身：前端 apiclient 的返回类型从这里 type-only 引用（实现即契约）。
export { ObsidianAskAction };
export { ObsidianCheckAction };
export { ObsidianExportAction };
export { ObsidianFrontmatterAction };
export { ObsidianGetAction };
export { ObsidianImportAction };
export { ObsidianProjectsAction };
export { ObsidianReadAction };
export { ObsidianScanAction };
export { ObsidianSetAction };
export { ObsidianSpecAction };
