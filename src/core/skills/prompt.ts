// 内嵌 prompt：把随包 skill 的标准 SOP 与随附内容（references/**、scripts/**）
// 拼成一段自包含的提示词正文。
//
// 为什么需要它：远程 / 临时会话里的 agent 不一定装过 ~/.claude/skills 下的
// `kn-obsidian-repair-unresolved-links`。两种取法：
//   · buildEmbeddedPrompt：完整 skill 包原文（SKILL.md + references + scripts，skill install 用）
//   · buildCompactPrompt：`prompt get` 用的精简 PROMPT.md（只留流程与要求，≤2000 字）
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { notFound } from '../errors/index.js';
import { assetsDir } from './index.js';

/** 内嵌 prompt 对应的 skill（与 assets/ 下的目录同名）。 */
export const EMBEDDED_PROMPT_SKILL = 'kn-obsidian-repair-unresolved-links';

/** `prompt get` 用的精简提示词资产（与完整 SKILL.md 并存，只留流程与要求）。 */
export const COMPACT_PROMPT_FILE = 'PROMPT.md';

/** 能内嵌为文本的文件扩展名；二进制 / 图片跳过。 */
const TEXT_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.py',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.sh',
  '.ps1',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
]);

export interface EmbeddedPromptDoc {
  /** 相对 skill 根的路径（SKILL.md / references/… / scripts/…）。 */
  ref: string;
  kind: 'sop' | 'reference' | 'script';
  bytes: number;
}

export interface EmbeddedPrompt {
  status: 'ok';
  skill: string;
  /** 完整提示词正文（SKILL.md 原文 + 随附文档/脚本），`prompt get` 原样输出。 */
  prompt: string;
  chars: number;
  docs: EmbeddedPromptDoc[];
}

async function listTextFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        await walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      if (!TEXT_EXTS.has(extname(e.name).toLowerCase())) continue;
      out.push(abs);
    }
  }
  await walk(root);
  return out.sort();
}

/** 随附内容的拼接段：Markdown 直接接原文；脚本包进围栏代码块（便于 agent 落盘执行）。 */
function sectionOf(ref: string, content: string): string {
  const body = content.replace(/\r\n/g, '\n').trimEnd();
  if (/\.md$/i.test(ref)) {
    return `\n\n---\n\n<!-- nx-kn 随包内嵌：${ref} -->\n\n${body}\n`;
  }
  const lang = extname(ref).slice(1);
  return `\n\n---\n\n<!-- nx-kn 随包内嵌脚本：${ref} -->\n\n\`\`\`${lang}\n${body}\n\`\`\`\n`;
}

/**
 * 组装内嵌 prompt。
 *
 * 顺序固定：`SKILL.md`（标准 SOP，原文）→ `references/**`（参考文档）→
 * `scripts/**`（随附脚本）。skill 资产缺失时抛 notFound —— 要如实报错，
 * 不能静默返回一份空提示词让 agent 空转。
 *
 * `opts.dir` 只给单测用：指到一份临时 skill 目录，验证脚本 / 参考文档也能内嵌。
 */
export async function buildEmbeddedPrompt(
  skill: string = EMBEDDED_PROMPT_SKILL,
  opts: { dir?: string } = {},
): Promise<EmbeddedPrompt> {
  const root = opts.dir ?? join(assetsDir(), skill);
  const sopFile = join(root, 'SKILL.md');
  if (!existsSync(sopFile)) {
    throw notFound(`内嵌 prompt 找不到 skill 资产：${skill}/SKILL.md`);
  }

  const parts: string[] = [];
  const docs: EmbeddedPromptDoc[] = [];
  async function add(abs: string, ref: string, kind: EmbeddedPromptDoc['kind']): Promise<void> {
    const content = await fsp.readFile(abs, 'utf8');
    docs.push({ ref, kind, bytes: Buffer.byteLength(content, 'utf8') });
    if (parts.length === 0) {
      // SOP 原文作为提示词主体：保留开头的 YAML frontmatter 与全部小节
      parts.push(content.replace(/\r\n/g, '\n').trimEnd() + '\n');
    } else {
      parts.push(sectionOf(ref, content));
    }
  }

  await add(sopFile, 'SKILL.md', 'sop');
  for (const abs of await listTextFiles(join(root, 'references'))) {
    await add(abs, relative(root, abs).split(sep).join('/'), 'reference');
  }
  for (const abs of await listTextFiles(join(root, 'scripts'))) {
    await add(abs, relative(root, abs).split(sep).join('/'), 'script');
  }

  const prompt = parts.join('');
  return { status: 'ok', skill, prompt, chars: prompt.length, docs };
}

/**
 * 组装 `prompt get` 的精简提示词：只读同目录的 `PROMPT.md`，不内嵌
 * references/scripts —— 一屏讲清流程与要求（内容要求：如实回答问题、准确丰富、
 * 讲底层原理、不反问），不再把完整的 45KB SOP 原文灌给 agent。
 */
export async function buildCompactPrompt(
  skill: string = EMBEDDED_PROMPT_SKILL,
  opts: { dir?: string } = {},
): Promise<EmbeddedPrompt> {
  const root = opts.dir ?? join(assetsDir(), skill);
  const file = join(root, COMPACT_PROMPT_FILE);
  if (!existsSync(file)) {
    throw notFound(`内嵌 prompt 找不到精简提示词资产：${skill}/${COMPACT_PROMPT_FILE}`);
  }
  const content = await fsp.readFile(file, 'utf8');
  const prompt = content.replace(/\r\n/g, '\n').trimEnd() + '\n';
  return {
    status: 'ok',
    skill,
    prompt,
    chars: prompt.length,
    docs: [{ ref: COMPACT_PROMPT_FILE, kind: 'sop', bytes: Buffer.byteLength(content, 'utf8') }],
  };
}
