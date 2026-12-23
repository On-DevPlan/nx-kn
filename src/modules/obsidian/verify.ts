// obsidian 域：写后验收（`obsidian check --new-file <相对路径>` 免快照模式）。
//
// 为什么需要：`check --snapshot` + `check --snapshot-before` 是两步差分，靠 agent 记住
// 「写前先存快照」并自己解读 JSON；一旦顺序错了就卡在 NOT_FOUND。这里把「写完目标笔记
// 之后的一次性验收」收成一条命令：直接判 文件存在 / frontmatter 合规 / 未引入新红链 /
// 原红链已解析，给出唯一结论 `conclusion` 与 `passed`，便于 prompt get 的收尾收敛。
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { badInput } from '../../core/errors/index.js';
import {
  DEFAULT_FRONTMATTER_KEYS,
  baseName,
  cleanLinkTarget,
  readVaultText,
  splitExt,
} from '../../core/obsidian-links.js';

export interface VerifyCheck {
  name: 'file' | 'frontmatter' | 'no_new_unresolved' | 'link_resolved';
  passed: boolean;
  detail: string;
}

export interface VerifyInputLink {
  link: string;
  sources: Array<{ file: string; line: number }>;
}

/** 归一化 `--new-file`：正斜杠相对路径，禁止绝对路径与 `..` 越界。 */
export function normalizeVaultRel(raw: string): string {
  const text = String(raw).trim();
  if (!text || isAbsolute(text)) {
    throw badInput(`--new-file 必须是 vault 内的相对路径: ${raw}`);
  }
  const rel = text.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const segs = rel.split('/');
  if (!rel || segs.some((s) => !s || s === '.' || s === '..')) {
    throw badInput(`--new-file 必须是 vault 内的相对路径: ${raw}`);
  }
  return rel;
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => resolve(p).replace(/\\/g, '/');
  const x = norm(a);
  const y = norm(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/** frontmatter 底线：首字符 `---`、闭合 `---`、creatime/tags/bklink 字段齐全。 */
function inspectFrontmatter(text: string): { passed: boolean; detail: string } {
  if (!text.startsWith('---')) {
    return { passed: false, detail: '文件第一个字符必须是 ---（frontmatter 置顶）' };
  }
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { passed: false, detail: 'frontmatter 缺少闭合的 ---' };
  const block = m[1]!;
  const missing = DEFAULT_FRONTMATTER_KEYS.filter((k) => !new RegExp(`^\\s*${k}\\s*:`, 'm').test(block));
  if (missing.length) {
    return { passed: false, detail: `frontmatter 缺字段: ${missing.join(', ')}（照抄 prompt 给的 frontmatter）` };
  }
  return { passed: true, detail: 'frontmatter 合规（--- 开头，creatime/tags/bklink 齐全）' };
}

/** 写后验收：一条命令给出收敛结论（passed + conclusion）。 */
export function verifyNewNote({
  vault,
  newFile,
  link,
  unresolved,
}: {
  vault: string;
  newFile: string;
  link?: string;
  unresolved: VerifyInputLink[];
}) {
  const rel = normalizeVaultRel(newFile);
  const abs = join(vault, rel);
  const exists = existsSync(abs);
  const fm = exists
    ? inspectFrontmatter(readVaultText(abs))
    : { passed: false, detail: `文件不存在: ${rel}` };

  const introduced = unresolved.filter((item) =>
    item.sources.some((s) => samePath(join(vault, String(s.file)), abs)),
  );
  const [stem] = splitExt(baseName(rel));
  const expected = cleanLinkTarget(String(link ?? '').trim() || stem);
  const still = unresolved.filter((item) => item.link === expected);

  const checks: VerifyCheck[] = [
    { name: 'file', passed: exists, detail: exists ? `文件已创建: ${rel}` : `文件不存在: ${rel}` },
    { name: 'frontmatter', passed: fm.passed, detail: fm.detail },
    {
      name: 'no_new_unresolved',
      passed: introduced.length === 0,
      detail: introduced.length
        ? `引入了未解析双链: ${introduced.map((x) => `[[${x.link}]]`).join(' ')}`
        : '未引入未解析双链',
    },
    {
      name: 'link_resolved',
      passed: still.length === 0,
      detail: still.length === 0 ? `[[${expected}]] 已解析` : `[[${expected}]] 仍未解析`,
    },
  ];
  const passed = checks.every((c) => c.passed);
  const failed = checks.filter((c) => !c.passed);
  const reasons = [...new Set(failed.map((c) => c.detail))];
  const conclusion = passed
    ? `[OK] passed=true · ${rel} 已就位：frontmatter 合规、未引入新红链、[[${expected}]] 已解析`
    : `[FAIL] passed=false · ${rel}：${reasons.join('；')}。修复后重跑本命令，直到 passed=true`;

  return {
    mode: 'verify',
    vault,
    newFile: rel,
    link: expected,
    passed,
    conclusion,
    checks,
    introduced: introduced.map((x) => ({ link: x.link, sources: x.sources })),
    stillUnresolved: still.map((x) => x.link),
  };
}
