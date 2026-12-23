// Obsidian 项目页：项目总览表格 + 抽屉（详情 / 导出 / 导入 / 设置）。
import { definePage } from './contract.js';

export default definePage({
  path: '/obsidian',
  nav: { label: 'Obsidian', order: 15 },
  page: () => import('../pages/obsidian/index.js'),
});
