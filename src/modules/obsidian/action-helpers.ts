// obsidian 域的共享常量与渲染助手（多条 action 共用，故单独成文件）。
import { APP_NAME } from '../../core/paths.js';
import { badInput } from '../../core/errors/index.js';

const USAGE_HINT = `${APP_NAME} obsidian set vault=<绝对路径>`;

export const ROOT_CAUSES = [
  '双链含不可见字符：半角空格 / 全角空格（　）/ NBSP（ ）/ 中文空格（　）',
  '双链首尾多了标点：`[[foo]]、` 被记成 `foo、` 找不到',
  '双链用了全角括号：`【foo】` 不是 `[[foo]]`',
  '目标文件名带空格但双链写成下划线/无空格（反之亦然）',
  '目标文件实际未创建（先确认新文件落地）',
  '目标文件在另一个目录但双链用了 basename（应改 [[path/file]] 或确保同目录唯一 basename）',
];

export const NAME_SOURCE_LABEL: Record<string, string> = {
  flag: '显式给定',
  binding: '沿用已有根文档绑定',
  derived: '自动推导',
};

export const PROJECT_NAME_HINT =
  'vault 里的项目目录名（缺省：先查已有 Base 绑定，再按 package.json → Cargo.toml → pyproject.toml → 目录名 推导；名字一旦定下不要改，改了该项目的 bklink 会集体变红链）';

export const SOURCE_LABEL: Record<string, string> = {
  flag: '--vault 参数',
  store: 'store 配置',
  env: '环境变量 NX_OBSIDIAN_VAULT',
  kb: 'kb 登记库兜底',
  cwd: '当前目录向上找 .obsidian',
};

export function lines(r: Record<string, unknown>): string[] {
  if (!r.configured) {
    return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)];
  }
  const out = [
    `vault      ${r.vault}（来源: ${SOURCE_LABEL[String(r.source)] || String(r.source) || '未知'}）`,
    `  .obsidian  ${r.hasObsidianMarker ? '存在' : '未发现（不像 Obsidian vault）'}`,
  ];
  for (const d of (r.docs as Array<{ key: string; rel: string; exists: boolean }>) || []) {
    out.push(`  ${d.key.padEnd(16)} ${d.rel}  ${d.exists ? '【存在】' : '【缺失】'}`);
  }
  for (const h of (r.hints as string[]) || []) out.push(`提示        ${h}`);
  return out;
}

export function patchOf(ctx: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (Array.isArray(ctx.pairs) && ctx.pairs.length) {
    for (const p of ctx.pairs) {
      const i = String(p).indexOf('=');
      if (i <= 0) {
        throw badInput(`用法: ${USAGE_HINT} —— 配置项需形如 k=v，收到: ${p}`);
      }
      patch[String(p).slice(0, i)] = String(p).slice(i + 1);
    }
    return patch;
  }
  for (const k of Object.keys(ctx)) {
    if (k !== 'pairs') patch[k] = ctx[k];
  }
  return patch;
}


