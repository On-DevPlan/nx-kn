// 笔记编辑页：仓库选择 / 目录树 / 正文 CRUD / 附件预览 / 红链修复 / AI 触发。
import { definePage } from './contract.js';

export default definePage({
  path: '/notes',
  nav: { label: '笔记编辑', order: 16 },
  page: () => import('../pages/notes/index.js'),
});
