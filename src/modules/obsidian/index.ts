// 模块装配：ModuleBase 子类 + actions/_manifest.generated.ts（gen-actions 产物）。
import { ModuleBase } from '../../runtime/types/module.js';
import { zodActionsOf } from '../../runtime/action-decorator.js';
import type { ZodBoundAction } from '../../runtime/action-decorator.js';
import { container } from '../../runtime/container.js';
import type { Container } from '../../runtime/container.js';
import { ACTIONS } from './actions/_manifest.generated.js';

export class Module extends ModuleBase {
  override readonly id = 'obsidian';
  override readonly title = 'Obsidian';
  override readonly order = 4;

  override readonly actions!: ZodBoundAction[];

  constructor(c: Container = container) {
    super();
    this.actions = ACTIONS.flatMap((Cls) => zodActionsOf(c.create(Cls)));
  }
}

export const obsidianModule = new Module();
