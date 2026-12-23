// obsidian 域的全部 action 声明（与旧版 id / CLI / HTTP 路由逐条对齐）。
import { z } from 'zod';
import { action } from '../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../runtime/action-base.js';
import { APP_NAME } from '../../core/paths.js';
import {
  ROOT_CAUSES,
  NAME_SOURCE_LABEL,
  PROJECT_NAME_HINT,
  lines,
  patchOf,
} from './action-helpers.js';
import * as base from './base.js';
import * as ops from './ops.js';
import * as migrate from './migrate.js';
import * as askSvc from './ask.js';

// ---- action 契约 ----

const getInput = z.object({
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianGetAction extends ActionBase<typeof getInput> {
  @action({
    id: 'obsidian.get',
    cli: ['obsidian', 'get'],
    http: ['GET', '/api/obsidian'],
    summary: '读取 obsidian 配置与解析后的路径（vault 来源、规范文档登记表、文档存在性）',
    input: getInput,
    render: (r) => lines(r).join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return base.get({ flagVault: ctx.vault });
  }
}

const setInput = z.object({
  pairs: z.array(z.string()).optional().describe('CLI 的 k=v 位置参数（可多个）'),
  vault: z.string().optional().describe('vault 绝对路径（HTTP 裸键）'),
});

export class ObsidianSetAction extends ActionBase<typeof setInput> {
  @action({
    id: 'obsidian.set',
    cli: ['obsidian', 'set'],
    http: ['POST', '/api/obsidian'],
    summary: '写入 obsidian 配置（vault=<绝对路径> / docs.<key>=<相对vault根的路径>，可多个；空值=注销该登记项；白名单外的键被拒绝）',
    restArg: 'pairs',
    input: setInput,
    render: (r) =>
      r.skipped
        ? '没有要写的键（k=v 形式至少一条）'
        : ['已写入（mutateStore 原子落盘）:', ...lines(r)].join('\n'),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return base.set({ patch: patchOf(ctx as Record<string, unknown>) });
  }
}

const specInput = z.object({
  doc: z.string().optional().describe('登记项的 key（content / questionnaire …）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianSpecAction extends ActionBase<typeof specInput> {
  @action({
    id: 'obsidian.spec',
    cli: ['obsidian', 'spec'],
    http: ['GET', '/api/obsidian/spec'],
    summary: '取内容规范文档：不给 --doc 列出登记项；给了 --doc 直接输出该文档全文（skill 靠它拿「内容要求」）',
    input: specInput,
    render: (r) => {
      if (r.configured === false) {
        return ['规范文档位置无法解析（vault 未设置）', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      if (r.content !== undefined) return String(r.content);
      const out = [`vault: ${r.vault}`, `规范文档登记项（${(r.docs as unknown[]).length}）:`];
      for (const d of r.docs as Array<{ key: string; rel: string; exists: boolean }>) {
        out.push(`  ${d.key.padEnd(16)} ${d.rel}  ${d.exists ? '【存在】' : '【缺失】'}`);
      }
      for (const h of (r.hints as string[]) || []) out.push(`提示: ${h}`);
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return base.spec({ doc: ctx.doc, flagVault: ctx.vault });
  }
}

const projectsInput = z.object({
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianProjectsAction extends ActionBase<typeof projectsInput> {
  @action({
    id: 'obsidian.projects',
    cli: ['obsidian', 'projects'],
    http: ['GET', '/api/obsidian/projects'],
    summary: '列出 vault 里 projects/ 下的项目树（每个项目的文档清单、根文档是否就位、未解析链接数；只读，不创建任何文件）',
    input: projectsInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      const list = r.projects as Array<Record<string, unknown>>;
      if (!r.count) {
        return [`vault: ${r.vault}`, '项目: 0', ...((r.hints as string[]) || []).map((h) => `提示: ${h}`)].join('\n');
      }
      const out = [`vault: ${r.vault}`, `项目: ${r.count}（${r.root}/）`];
      for (const p of list) {
        const baseName = p.base ? String(p.base).split('/').pop() : '(缺)';
        out.push('');
        out.push(
          `[${p.name}]  ${p.docs} 篇 md · 根文档 ${baseName} · 未解析 ${p.unresolved} · 更新 ${p.updatedAt || '-'}`,
        );
        if (p.projectPath) out.push(`  绑定 ${p.projectPath}`);
        for (const d of p.documents as Array<{ file: string; title: string }>) {
          out.push(`  - ${d.file}    ${d.title}`);
        }
      }
      for (const h of (r.hints as string[]) || []) out.push(`提示: ${h}`);
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.projects({ flagVault: ctx.vault });
  }
}

const readInput = z.object({
  file: z.string().describe('笔记路径（相对 vault 根）'),
  from: z.number().optional().describe('起始行（1 起，含端点；缺省 = 1）'),
  to: z.number().optional().describe('结束行（含端点；缺省 = 最后一行）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianReadAction extends ActionBase<typeof readInput> {
  @action({
    id: 'obsidian.read',
    cli: ['obsidian', 'read'],
    http: ['GET', '/api/obsidian/read'],
    summary: '读一篇 vault 笔记的内容（走与 scan 同一条解码链，GBK/BOM 免乱码；--from/--to 取行区间）',
    input: readInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      return [
        `${r.file} · 第 ${r.from}-${r.to} 行 / 共 ${r.total} 行 · vault: ${r.vault}`,
        ...(r.lines as Array<{ n: number; text: string }>).map((l) => `${String(l.n).padStart(5)}  ${l.text}`),
      ].join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return base.read({ file: ctx.file, from: ctx.from, to: ctx.to, flagVault: ctx.vault });
  }
}

const scanInput = z.object({
  project: z.string().optional().describe('只扫这个项目的目录（vault 的 projects/<项目名>/）'),
  'project-name': z.string().optional().describe(PROJECT_NAME_HINT),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
  out: z.string().optional().describe('把结果写成 JSON 文件（相对 vault 根）'),
});

export class ObsidianScanAction extends ActionBase<typeof scanInput> {
  @action({
    id: 'obsidian.scan',
    cli: ['obsidian', 'scan'],
    http: ['POST', '/api/obsidian/scan'],
    summary: '扫未解析双链（--project <项目根> 时只扫该项目的目录，多项目并发互不干扰；不带则扫全库）',
    input: scanInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      const scopeLine = r.scope
        ? `范围: ${r.scope}（本项目 · 名字来源: ${NAME_SOURCE_LABEL[String(r.projectNameSource)] || String(r.projectNameSource) || '未知'}）`
        : '范围: 全库';
      const out = [
        `vault: ${r.vault}`,
        `来源: ${r.via === 'cli' ? 'obsidian CLI' : '内置解析'}`,
        scopeLine,
        `未解析双链: ${r.count}`,
      ];
      for (const item of r.links as Array<{ link: string; sources: Array<{ file: string; line: number }> }>) {
        const where = item.sources.map((s) => `${s.file}:${s.line}`).join(', ');
        out.push(`  [[${item.link}]]  ← ${where}`);
      }
      for (const h of (r.hints as string[]) || []) out.push(`提示: ${h}`);
      if (r.out) out.push(`已写出: ${r.out}`);
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.scan({
      flagVault: ctx.vault,
      out: ctx.out,
      project: ctx.project,
      projectName: ctx['project-name'],
    });
  }
}

const frontmatterInput = z.object({
  link: z.string().describe('笔记名（双链文本）'),
  source: z.string().optional().describe('引用了这个链接的源文件（相对 vault 根）'),
  locate: z.boolean().optional().describe('扫全库找出所有引用源'),
  project: z.string().optional().describe('项目解读模式：这篇文档讲的是哪个代码库（绝对路径）'),
  spec: z.string().optional().describe('规范/风格文档的登记 key（可逗号分隔多个）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianFrontmatterAction extends ActionBase<typeof frontmatterInput> {
  @action({
    id: 'obsidian.frontmatter',
    cli: ['obsidian', 'frontmatter'],
    http: ['GET', '/api/obsidian/frontmatter'],
    summary: '生成新笔记的 frontmatter YAML 段（creatime / tags / bklink，可加 project=<项目根>、--spec <key> 链接规范文档）',
    input: frontmatterInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      return String(r.yaml);
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.frontmatter({
      link: ctx.link,
      source: ctx.source,
      locate: ctx.locate,
      project: ctx.project,
      spec: ctx.spec,
      flagVault: ctx.vault,
    });
  }
}

const checkInput = z.object({
  snapshot: z.string().optional().describe('把当前未解析链接存到这个文件（相对 vault 根）'),
  'snapshot-before': z.string().optional().describe('与这个快照文件比对'),
  'new-file': z.string()
    .optional()
    .describe('刚写完的新文件（相对 vault 根；单独用 = 写后验收，免快照直接给 passed/结论）'),
  link: z.string().optional().describe('写后验收期望解析的红链（缺省由 --new-file 文件名推断）'),
  project: z.string().optional().describe('只 check 这个项目的目录'),
  'project-name': z.string().optional().describe(PROJECT_NAME_HINT),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianCheckAction extends ActionBase<typeof checkInput> {
  @action({
    id: 'obsidian.check',
    cli: [['obsidian', 'check'], ['obsidian', 'postcheck']],
    http: ['POST', '/api/obsidian/check'],
    summary:
      '校验新笔记：--new-file 单独用 = 写后验收（免快照，直接给 passed/收敛结论）；--snapshot 存快照；--snapshot-before + --new-file 做差分',
    input: checkInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      if (r.mode === 'snapshot') return `[SNAPSHOT] ${r.count} 个未解析双链已存到 ${r.snapshot}`;
      if (r.mode === 'verify') return String(r.conclusion);
      if (r.passed) return `[OK] 新文件 ${r.newFile} 未引入新的未解析双链`;
      const out = [
        `[FAIL] 新文件 ${r.newFile} 引入了 ${(r.newUnresolved as unknown[]).length} 个未解析双链：`,
        ...(r.newUnresolved as Array<{ link: string; sources: unknown }>).map(
          (x) => `  - [[${x.link}]]  (sources: ${JSON.stringify(x.sources)})`,
        ),
        '',
        '常见根因（按发生概率排序）：',
        ...ROOT_CAUSES.map((c, i) => `  ${i + 1}. ${c}`),
        '',
        '修复方式：用 Edit 把新文件里 [[<坏>]] 改成 [[<好>]]，然后再跑一次 check',
      ];
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return ops.check({
      snapshot: ctx.snapshot,
      snapshotBefore: ctx['snapshot-before'],
      newFile: ctx['new-file'],
      link: ctx.link,
      flagVault: ctx.vault,
      project: ctx.project,
      projectName: ctx['project-name'],
    });
  }
}

const askInput = z.object({
  question: z.string().optional().describe('原始提问（不带 = 仅初始化根文档）'),
  project: z.string().optional().describe('项目根绝对路径（缺省用当前目录）'),
  'project-name': z.string().optional().describe(PROJECT_NAME_HINT),
  source: z.string().optional().describe('问题出处（vault 内相对路径）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianAskAction extends ActionBase<typeof askInput> {
  @action({
    id: 'obsidian.ask',
    cli: ['obsidian', 'ask'],
    http: ['POST', '/api/obsidian/ask'],
    summary: '项目域提问的位置入口：定位/首次初始化 Base-<项目名>.md，把提问清洗后以 [[…]] 追加到根文档末尾（幂等）',
    input: askInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      const q = r.question as { link: string; original: string; rewritten: boolean } | null;
      const askLine = !q
        ? '提问       （未带 --question：仅初始化根文档）'
        : r.appended
          ? `提问       [[${q.link}]]  ← 追加到第 ${r.line} 行${q.rewritten ? `（原文「${q.original}」含非法字符，已清洗）` : ''}`
          : `提问       [[${q.link}]]  ← 已在第 ${r.line} 行（重复提问，未重复追加）`;
      const out = [
        `vault      ${r.vault}`,
        `项目       ${r.projectName}（${r.project}） · 名字来源: ${NAME_SOURCE_LABEL[String(r.projectNameSource)] || String(r.projectNameSource) || '未知'}`,
        `根文档     ${(r.base as { rel: string }).rel}${r.base && (r.base as { created: boolean }).created ? '（本次新建）' : '（已存在，原样使用）'}`,
        askLine,
      ];
      if (r.source) {
        const s = r.source as { rel: string; hasLink: boolean; line: number | null };
        out.push(`出处       ${s.rel}${s.hasLink ? ` 第 ${s.line} 行` : '（那里没有这个双链——请核对出处）'}`);
      }
      if (r.note) out.push(`答案笔记   ${(r.note as { path: string }).path}`);
      for (const rel of (r.relations as string[]) || []) out.push(`关系       ${rel}`);
      out.push(
        '',
        '下一步（按 skill 标准 9 步走，占位全部用上面的值）:',
        `  ${r.next || `${APP_NAME} obsidian frontmatter --source ${(r.base as { rel: string }).rel} --project ${r.project}`}`,
        '  答案写到上面的「答案笔记」路径；除根文档外不要再创建任何文档树 / 索引 / 清单文件',
        '  正文必须是「回答这个问句」的实质内容（读源码 / 读资料后写出来的答案），',
        '  不是「这条问句是什么」的说明——后者等于把红链留着、把答案丢掉',
      );
      if (r.note && (r.note as { frontmatter?: string }).frontmatter) {
        out.push('', '目标笔记的 frontmatter（照抄，不要自己编）:', String((r.note as { frontmatter: string }).frontmatter));
      }
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return askSvc.ask({
      question: ctx.question,
      project: ctx.project,
      projectName: ctx['project-name'],
      source: ctx.source,
      flagVault: ctx.vault,
    });
  }
}

const exportInput = z.object({
  name: z.string().optional().describe('要导出的项目名（逗号分隔）'),
  all: z.boolean().optional().describe('导出 projects/ 下全部项目（与 --name 互斥）'),
  out: z.string().optional().describe('输出 zip 路径（不填：HTTP 回下载，CLI 落当前目录）'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianExportAction extends ActionBase<typeof exportInput> {
  @action({
    id: 'obsidian.export',
    cli: ['obsidian', 'export'],
    http: ['POST', '/api/obsidian/export'],
    httpFile: true,
    summary: '把一个或多个项目导出成 zip（含 manifest.json：项目名 / project 绑定 / 逐文件 sha256；不含索引）',
    input: exportInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      const out = [
        `导出 ${(r.projects as unknown[]).length} 个项目 / ${r.fileCount} 个文件 / 原文 ${migrate.fmtBytes(Number(r.fileBytes))} → 包 ${migrate.fmtBytes(Number(r.bytes))}`,
        r.out
          ? `包体: ${r.out}${r.defaultedOut ? '（未指定 --out，已落在当前目录）' : ''}`
          : `包体: ${r.filename}（由 HTTP 回给浏览器下载）`,
      ];
      for (const p of r.projects as Array<{ name: string; files: number; bytes: number; projectPath: string | null }>) {
        out.push(`  [${p.name}] ${p.files} 文件 · ${migrate.fmtBytes(p.bytes)} · project: ${p.projectPath || '（未绑定）'}`);
      }
      for (const s of (r.skipped as Array<{ path: string; reason: string }>) || []) {
        out.push(`跳过: ${s.path}（${s.reason}）`);
      }
      if (r.next) out.push('', `下一步: ${r.next}`);
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>, opts?: { transport?: string }) {
    return migrate.exportProjects({
      names: ctx.name,
      all: ctx.all,
      out: ctx.out,
      flagVault: ctx.vault,
      transport: opts?.transport,
    });
  }
}

const importInput = z.object({
  file: z.string().describe('要导入的 zip 路径（面板拖拽时由上传自动填入）'),
  force: z.boolean().optional().describe('覆盖同名项目（覆盖前备份到数据目录的 backup/）'),
  'dry-run': z.boolean().optional().describe('只校验与规划，不写入任何文件'),
  'project-path': z.string().optional().describe('把 Base 里的 project 绑定改写成这个代码库绝对路径'),
  vault: z.string().optional().describe('vault 绝对路径（覆盖配置）'),
});

export class ObsidianImportAction extends ActionBase<typeof importInput> {
  @action({
    id: 'obsidian.import',
    cli: ['obsidian', 'import'],
    http: ['POST', '/api/obsidian/import'],
    httpUpload: { maxBytes: 256 * 1024 * 1024 },
    summary: '从 zip 导入项目（以 manifest 为准逐文件校验 sha256；同名项目默认拒绝，--force 覆盖并先整目录备份）',
    input: importInput,
    render: (r) => {
      if (r.configured === false) {
        return ['vault 未设置', ...((r.hints as string[]) || []).map((h) => `  ${h}`)].join('\n');
      }
      if (r.dryRun) {
        const out = [`[DRY-RUN] 目标 vault: ${r.vault}`, `包: ${r.file}`, `将导入 ${(r.wouldImport as unknown[]).length} 个项目:`];
        for (const p of r.wouldImport as Array<Record<string, unknown>>) {
          out.push(
            `  [${p.name}] ${p.files} 文件 · ${migrate.fmtBytes(Number(p.bytes))}` +
              `${p.conflict ? ' · 已存在（需 --force）' : ''}` +
              ` · project: ${p.projectPath || '（未绑定）'}${p.projectPathExists === false ? '（本机不存在）' : ''}`,
          );
        }
        for (const x of (r.ignored as string[]) || []) out.push(`忽略（manifest 未列）: ${x}`);
        out.push('', String(r.note || ''));
        return out.join('\n');
      }
      const out = [`已导入 ${(r.imported as unknown[]).length} 个项目 → ${r.vault}`];
      for (const p of r.imported as Array<Record<string, unknown>>) {
        out.push(
          `  [${p.name}] ${p.dir}/ · ${p.files} 文件` +
            ` · project: ${p.projectPath || '（未绑定）'}${p.projectPathRewritten ? '（已改写）' : ''}`,
        );
      }
      if (r.backup) out.push(`备份（被覆盖的旧目录）: ${r.backup}`);
      for (const x of (r.ignored as string[]) || []) out.push(`忽略（manifest 未列）: ${x}`);
      out.push('', `下一步: ${r.next}`);
      return out.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return migrate.importProjects({
      file: ctx.file,
      uploadName: (ctx as Record<string, unknown>).uploadName as string | undefined,
      force: ctx.force,
      dryRun: ctx['dry-run'],
      projectPath: ctx['project-path'],
      flagVault: ctx.vault,
    });
  }
}

// 导入上传会把原始文件名放进 __uploadName（由 runtime/api.ts 注入到 raw，但 Zod 默认剥未知键），
// 因此这里用 opts.transport 无法取到——uploadName 在 api.ts 中塞进 zod parse 后的对象之前，
// 已经通过 ctx.file 对应的临时路径传入；为保留回显，我们在 api.ts 里注入 __uploadName 后由
// action 从 opts 读取（见 runtime/api.ts 的 uploadName 透传）。
export const ACTIONS = [
  ObsidianGetAction,
  ObsidianSetAction,
  ObsidianSpecAction,
  ObsidianProjectsAction,
  ObsidianReadAction,
  ObsidianScanAction,
  ObsidianFrontmatterAction,
  ObsidianCheckAction,
  ObsidianAskAction,
  ObsidianExportAction,
  ObsidianImportAction,
];
