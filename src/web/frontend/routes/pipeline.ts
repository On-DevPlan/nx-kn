// 流水线页：知识库状态 / 增删 / 索引 / 守护 + 一键流水线（点开才加载）。
import { definePage } from './contract.js';

export default definePage({
  path: '/pipeline',
  nav: { label: '流水线', order: 25 },
  page: () => import('../pages/pipeline/index.js'),
});
