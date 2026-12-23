// obsidian 域：项目域提问（位置初始化的唯一入口）。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { notFound } from '../../core/errors/index.js';
import { findLinkSources, genFrontmatterYaml, pythonTrim, readVaultText, sanitizeName } from '../../core/obsidian-links.js';
import { isDir, resolvePaths, resolveVault } from './base.js';
import { resolveProjectName } from './ops.js';

export async function ask({
  question,
  project,
  projectName,
  source,
  flagVault,
}: {
  question?: string;
  project?: string;
  projectName?: string;
  source?: string;
  flagVault?: string;
} = {}) {
  const original = pythonTrim(String(question ?? ''));

  const { vault, source: vaultSource } = await resolveVault({ flagVault });
  if (!vault) {
    return { status: 'ok', configured: false, hints: (await resolvePaths({ flagVault })).hints };
  }
  if (!isDir(vault)) throw notFound(`vault 目录不存在: ${vault}`);

  const projectAbs = resolve(String(project || process.cwd()));
  if (!isDir(projectAbs)) {
    throw notFound(`项目目录不存在: ${projectAbs}（项目域提问必须绑定一个真实存在的代码库）`);
  }

  const { name, source: nameSource } = resolveProjectName(vault, projectAbs, projectName);
  const dirRel = `projects/${name}`;
  const baseRel = `${dirRel}/Base-${name}.md`;
  const baseAbs = join(vault, baseRel);

  const hasQuestion = original.length > 0;
  const link = hasQuestion ? sanitizeName(original) : null;

  const baseExisted = existsSync(baseAbs);
  let text: string;
  if (baseExisted) {
    text = readVaultText(baseAbs);
  } else {
    text = `${genFrontmatterYaml({ bklink: [], extra: { project: projectAbs } })}\n\n# ${name}\n`;
  }

  const base = { rel: baseRel, abs: baseAbs, existed: baseExisted, created: !baseExisted };

  const noteBkl = [`Base-${name}`, link].filter(Boolean) as string[];
  const noteFrontmatter = link
    ? genFrontmatterYaml({ bklink: noteBkl, extra: { project: projectAbs } })
    : null;

  let sourceInfo: { rel: string; hasLink: boolean; line: number | null } | null = null;
  if (source && link) {
    const sourceRel = String(source).replace(/\\/g, '/');
    const hit = findLinkSources(vault, link).find((s) => s.file === sourceRel) || null;
    sourceInfo = { rel: sourceRel, hasLink: !!hit, line: hit ? hit.line : null };
  }

  if (!hasQuestion) {
    if (!baseExisted) {
      await fsp.mkdir(join(vault, dirRel), { recursive: true });
      await fsp.writeFile(baseAbs, text, 'utf8');
    }
    return {
      status: 'ok',
      configured: true,
      vault,
      vaultSource,
      project: projectAbs,
      projectName: name,
      projectNameSource: nameSource,
      base,
      source: sourceInfo,
      question: null,
      appended: false,
      duplicate: false,
      line: null,
      note: null,
    };
  }

  const marker = `[[${link}]]`;
  const existingLine = text.split('\n').findIndex((lineText) => lineText.includes(marker));
  if (existingLine >= 0) {
    return {
      status: 'ok',
      configured: true,
      vault,
      vaultSource,
      project: projectAbs,
      projectName: name,
      projectNameSource: nameSource,
      base,
      source: sourceInfo,
      question: { original, link, rewritten: link !== original },
      appended: false,
      duplicate: true,
      line: existingLine + 1,
      note: {
        dir: dirRel,
        path: `${dirRel}/${link}.md`,
        filename: `${link}.md`,
        frontmatter: noteFrontmatter,
      },
    };
  }

  const endsWithNewline = text.endsWith('\n');
  const newText = endsWithNewline ? `${text}${marker}\n` : `${text}\n${marker}\n`;
  const line = endsWithNewline ? text.split('\n').length : text.split('\n').length + 1;
  await fsp.mkdir(join(vault, dirRel), { recursive: true });
  await fsp.writeFile(baseAbs, newText, 'utf8');

  return {
    status: 'ok',
    configured: true,
    vault,
    vaultSource,
    project: projectAbs,
    projectName: name,
    projectNameSource: nameSource,
    base,
    source: sourceInfo,
    question: { original, link, rewritten: link !== original },
    appended: true,
    duplicate: false,
    line,
    note: {
      dir: dirRel,
      path: `${dirRel}/${link}.md`,
      filename: `${link}.md`,
      frontmatter: noteFrontmatter,
    },
    relations: [
      `Base ↔ 目标：根文档第 ${line} 行的 [[${link}]]`,
      sourceInfo
        ? `出处 ↔ 目标：${sourceInfo.rel}${sourceInfo.hasLink ? ` 第 ${sourceInfo.line} 行` : '（那里没有这个双链，请核对出处）'}`
        : `出处 ↔ 目标：由 Base 第 ${line} 行的 [[${link}]] 建立`,
    ],
    next:
      `Write ${dirRel}/${link}.md —— 内容 = 返回的 note.frontmatter + 空行 + 正文（frontmatter 照抄，不要自己编）` +
      `；正文必须是「回答这个问句」的实质内容（读源码 / 读资料后写出来的答案），` +
      `不是「这条问句是什么」的说明`,
  };
}
