// 编程入口：供其他工具 / agent 以库方式调用。
// 导出的是各模块的 service（业务真相源）与装配层，库用方自己组织 I/O。
export * as store from './core/store.js';
export * as errors from './core/errors/index.js';
export * as zg from './core/zg.js';
export * as contract from './core/contract-snapshot.js';

export * as home from './modules/home/service.js';
export * as kb from './modules/kb/ops.js';
export * as crawl from './modules/crawl/ops.js';
export * as obsidian from './modules/obsidian/ops.js';
export * as web from './core/web.js';
export * as zip from './core/zip.js';
export * as skillSeekers from './core/skill-seekers.js';

// 装配层
export { Registry, registry, MODULES, ACTIONS } from './runtime/registry.js';
export { ApiRouter } from './runtime/api.js';
export { PanelServer, startServer } from './runtime/server.js';
export { CliApp, runCli } from './runtime/cli.js';

// IoC 与 action 基类
export { Container, container } from './runtime/container.js';
export { ActionBase, type ActionInput, type ActionRunMeta } from './runtime/action-base.js';
export { action, zodActionsOf } from './runtime/action-decorator.js';
