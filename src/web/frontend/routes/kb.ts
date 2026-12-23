// 知识库检索页（只做检索；库与索引管理在流水线页）。
import { definePage } from './contract.js';

export default definePage({
  path: '/kb',
  nav: { label: '知识库', order: 20 },
  page: () => import('../pages/kb/index.js'),
});
