// 知识库管理页：知识库状态 / 增删 / 索引 / 守护（点开才加载）。
import { definePage } from './contract.js';

export default definePage({
  path: '/pipeline',
  nav: { label: '知识库管理', order: 25 },
  page: () => import('../pages/pipeline/index.js'),
});
