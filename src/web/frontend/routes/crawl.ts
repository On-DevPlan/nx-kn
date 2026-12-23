// 资料采集页：采集源管理（添加 / 抓取 / 移除）。
import { definePage } from './contract.js';

export default definePage({
  path: '/crawl',
  nav: { label: '资料采集', order: 30 },
  page: () => import('../pages/crawl/index.js'),
});
