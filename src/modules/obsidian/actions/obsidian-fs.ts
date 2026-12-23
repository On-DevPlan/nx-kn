// obsidian 域：vault 文件系统类 action（仓库选择 / 目录树 / 正文 CRUD / 附件读取）。
//
// 放在 actions/ 下是硬约定：gen-actions 只扫这个目录，模块装配只读生成清单。
import { z } from 'zod';
import { action } from '../../../runtime/action-decorator.js';
import { ActionBase, type ActionInput } from '../../../runtime/action-base.js';
import * as fs from '../fs.js';

const vaultField = z.string().optional().describe('vault 绝对路径（覆盖配置）');

const vaultsInput = z.object({ vault: vaultField });

export class ObsidianVaultsAction extends ActionBase<typeof vaultsInput> {
  @action({
    id: 'obsidian.vaults',
    cli: ['obsidian', 'vaults'],
    http: ['GET', '/api/obsidian/vaults'],
    summary: '列出可选的 Obsidian 仓库（配置 + 知识库登记库 + 环境变量，标出当前生效的那个）',
    input: vaultsInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string().nullable(),
      count: z.number(),
      vaults: z.array(
        z.object({
          path: z.string(),
          name: z.string(),
          source: z.string(),
          isObsidian: z.boolean(),
          current: z.boolean(),
        }),
      ),
    }),
    render: (r) => {
      const lines = [`当前 vault: ${r.vault || '（未设置）'}`, `可选 ${r.count} 个:`];
      for (const v of r.vaults) {
        lines.push(
          `  ${v.current ? '*' : ' '} [${v.name}] ${v.path}` +
            `（来源 ${v.source}${v.isObsidian ? ' · Obsidian' : ''}）`,
        );
      }
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.vaults({ flagVault: ctx.vault });
  }
}

const treeInput = z.object({
  dir: z.string().optional().describe('要列出的目录（相对 vault 根；缺省 = 根）'),
  all: z.boolean().optional().describe('连隐藏文件一起列（.obsidian / .trash / .git 仍整棵跳过）'),
  vault: vaultField,
});

export class ObsidianTreeAction extends ActionBase<typeof treeInput> {
  @action({
    id: 'obsidian.tree',
    cli: ['obsidian', 'tree'],
    http: ['GET', '/api/obsidian/tree'],
    summary: '列出一个目录的内容（目录 / 笔记 / 附件 / 其他，带大小与修改时间）',
    input: treeInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      dir: z.string(),
      count: z.number(),
      entries: z.array(
        z.object({
          name: z.string(),
          path: z.string(),
          kind: z.string(),
          ext: z.string(),
          size: z.number().nullable(),
          mtime: z.string().nullable(),
          childCount: z.number().nullable(),
        }),
      ),
    }),
    render: (r) => {
      const lines = [`vault: ${r.vault}`, `目录: ${r.dir || '/'}（${r.count} 项）`];
      for (const e of r.entries) {
        const mark = e.kind === 'dir' ? 'd' : e.kind === 'note' ? 'n' : e.kind === 'attachment' ? 'a' : '-';
        const extra = e.kind === 'dir' ? `${e.childCount ?? '?'} 项` : `${e.size ?? '?'} B`;
        lines.push(`  ${mark} ${e.name}  ${extra}`);
      }
      return lines.join('\n');
    },
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.tree({ dir: ctx.dir, all: ctx.all, flagVault: ctx.vault });
  }
}

const noteInput = z.object({
  file: z.string().describe('笔记路径（相对 vault 根，必须以 .md 结尾）'),
  vault: vaultField,
});

export class ObsidianNoteAction extends ActionBase<typeof noteInput> {
  @action({
    id: 'obsidian.note',
    cli: ['obsidian', 'note'],
    http: ['GET', '/api/obsidian/note'],
    summary: '读一篇笔记的全文与 sha256（编辑器用它做乐观锁基准）',
    args: ['file'],
    input: noteInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      file: z.string(),
      path: z.string(),
      total: z.number(),
      bytes: z.number(),
      content: z.string(),
      sha256: z.string(),
    }),
    render: (r) => r.content,
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.note({ file: ctx.file, flagVault: ctx.vault });
  }
}

const writeInput = z.object({
  file: z.string().describe('笔记路径（相对 vault 根，必须以 .md 结尾）'),
  content: z.string().describe('笔记全文（覆盖写；新建时即初始内容）'),
  expectedSha256: z
    .string()
    .optional()
    .describe('乐观锁：传读取时的 sha256；与磁盘不一致时拒绝写入（防止覆盖别人的改动）'),
  vault: vaultField,
});

export class ObsidianWriteAction extends ActionBase<typeof writeInput> {
  @action({
    id: 'obsidian.write',
    cli: ['obsidian', 'write'],
    http: ['POST', '/api/obsidian/note'],
    summary: '写入 / 更新一篇笔记（整篇覆盖；带 expectedSha256 时做乐观锁校验）',
    args: ['file'],
    input: writeInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      file: z.string(),
      path: z.string(),
      created: z.boolean(),
      bytes: z.number(),
      sha256: z.string(),
      total: z.number(),
    }),
    render: (r) =>
      `${r.created ? '已创建' : '已写入'} ${r.file}（${r.bytes} B / ${r.total} 行）\n  sha256 ${r.sha256}`,
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.write({
      file: ctx.file,
      content: ctx.content,
      expectedSha256: ctx.expectedSha256,
      flagVault: ctx.vault,
    });
  }
}

const mkdirInput = z.object({
  dir: z.string().describe('要创建的目录（相对 vault 根，可多级）'),
  vault: vaultField,
});

export class ObsidianMkdirAction extends ActionBase<typeof mkdirInput> {
  @action({
    id: 'obsidian.mkdir',
    cli: ['obsidian', 'mkdir'],
    http: ['POST', '/api/obsidian/mkdir'],
    summary: '创建一个目录（可多级；已存在时如实报 created=false）',
    args: ['dir'],
    input: mkdirInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      dir: z.string(),
      path: z.string(),
      created: z.boolean(),
    }),
    render: (r) => `${r.created ? '已创建目录' : '目录已存在'}: ${r.dir}`,
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.mkdir({ dir: ctx.dir, flagVault: ctx.vault });
  }
}

const moveInput = z.object({
  from: z.string().describe('原路径（相对 vault 根；文件或目录）'),
  to: z.string().describe('目标路径（相对 vault 根；改名 / 移动都走它）'),
  overwrite: z.boolean().optional().describe('目标已存在时覆盖（默认拒绝，避免误删）'),
  vault: vaultField,
});

export class ObsidianMoveAction extends ActionBase<typeof moveInput> {
  @action({
    id: 'obsidian.move',
    cli: ['obsidian', 'move'],
    http: ['POST', '/api/obsidian/move'],
    summary: '改名 / 移动文件或目录（目标已存在时默认拒绝，--overwrite 才覆盖）',
    args: ['from', 'to'],
    input: moveInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      from: z.string(),
      to: z.string(),
      replaced: z.boolean(),
    }),
    render: (r) => `已移动: ${r.from} → ${r.to}${r.replaced ? '（覆盖了同名目标）' : ''}`,
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.move({ from: ctx.from, to: ctx.to, overwrite: ctx.overwrite, flagVault: ctx.vault });
  }
}

const deleteInput = z.object({
  path: z.string().describe('要删除的文件或目录（相对 vault 根）'),
  purge: z.boolean().optional().describe('永久删除（默认移入 vault 的 .trash，可在 Obsidian 里撤销）'),
  vault: vaultField,
});

export class ObsidianDeleteAction extends ActionBase<typeof deleteInput> {
  @action({
    id: 'obsidian.delete',
    cli: [['obsidian', 'delete'], ['obsidian', 'rm']],
    http: ['POST', '/api/obsidian/delete'],
    summary: '删除文件或目录（默认移入 .trash；--purge 永久删除）',
    args: ['path'],
    input: deleteInput,
    output: z.object({
      status: z.string(),
      configured: z.boolean(),
      vault: z.string(),
      path: z.string(),
      trashed: z.string().nullable(),
      deleted: z.boolean(),
    }),
    render: (r) => (r.deleted ? `已永久删除: ${r.path}` : `已移入回收站: ${r.path}\n  ${r.trashed}`),
  })
  override async run(ctx: ActionInput<this['_input']>) {
    return fs.remove({ path: ctx.path, purge: ctx.purge, flagVault: ctx.vault });
  }
}

const assetInput = z.object({
  file: z.string().describe('附件路径（相对 vault 根，如图片 / PDF）'),
  vault: vaultField,
});

export class ObsidianAssetAction extends ActionBase<typeof assetInput> {
  @action({
    id: 'obsidian.asset',
    cli: ['obsidian', 'asset'],
    http: ['GET', '/api/obsidian/asset'],
    httpFile: true,
    summary: '读取附件：HTTP 直接回字节（带正确 content-type），CLI 只给路径与元信息',
    args: ['file'],
    input: assetInput,
    render: (r) => `${r.file} · ${r.size} B · ${r.mime}\n  ${r.path}`,
  })
  override async run(ctx: ActionInput<this['_input']>, meta?: { transport?: string }) {
    return fs.asset({ file: ctx.file, flagVault: ctx.vault, transport: meta?.transport });
  }
}
