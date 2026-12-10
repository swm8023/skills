#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const FILLER_PATTERNS = [
  { id: 'chat-residue', re: /好问题！|希望这对您有帮助|希望对你有帮助/u },
  { id: 'runway-filler', re: /让我们深入看看|以下是你需要知道的/u },
  { id: 'empty-elevation', re: /标志着[^。！？\n]{0,12}新时代|彰显了[^。！？\n]{0,16}不懈追求/u },
  { id: 'placeholder', re: /\b(?:TBD|TODO)\b/u },
];

const BAD_LINK_TEXT_RE = /\[(?:点击这里|点这里|这里|click here|here)\]\([^)]+\)/giu;

function splitFrontmatter(md) {
  const norm = md.replace(/\r\n/g, '\n');
  const m = norm.match(/^---\n([\s\S]*?)\n---\n/u);
  if (!m) return { frontmatter: null, body: norm };
  return { frontmatter: m[1], body: norm.slice(m[0].length) };
}

function parseBlocks(md) {
  const { frontmatter, body } = splitFrontmatter(md);
  const lines = body.split('\n');
  const codeBlocks = [];
  const proseLines = [];
  let inFence = false;
  let fenceChar = null;
  let fenceBuf = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fm = line.match(/^(`{3,}|~{3,})(.*)$/u);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceBuf = [line];
      } else if (line.startsWith(fenceChar.repeat(3))) {
        fenceBuf.push(line);
        codeBlocks.push(fenceBuf.join('\n'));
        inFence = false;
        fenceChar = null;
        fenceBuf = [];
      } else {
        fenceBuf.push(line);
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
    } else {
      proseLines.push({ lineNo: i + 1, text: line });
    }
  }
  return { frontmatter, codeBlocks, proseLines };
}

function extractHeadings(proseLines) {
  const headings = [];
  for (const item of proseLines) {
    const m = item.text.match(/^(#{1,6})\s+(.+?)\s*$/u);
    if (m) headings.push({ level: m[1].length, title: m[2], lineNo: item.lineNo });
  }
  return headings;
}

function extractLinkTargets(proseLines) {
  const targets = [];
  for (const item of proseLines) {
    const clean = item.text.replace(/`[^`\n]+`/gu, '');
    for (const m of clean.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
      targets.push(m[1]);
    }
  }
  return targets;
}

export function checkDoc(afterMd, options = {}) {
  const errors = [];
  const warnings = [];
  const after = parseBlocks(afterMd);
  const headings = extractHeadings(after.proseLines);

  // 1. Heading hierarchy checks
  const h1Count = headings.filter((h) => h.level === 1).length;
  if (h1Count > 1) {
    errors.push(`headings: expected at most 1 H1, found ${h1Count}`);
  }
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level > headings[i - 1].level + 1) {
      errors.push(
        `headings: skipped heading level H${headings[i - 1].level} -> H${headings[i].level} at line ${headings[i].lineNo}`,
      );
    }
  }

  // 2. Link text & chat/filler residue checks on prose
  for (const item of after.proseLines) {
    const clean = item.text.replace(/`[^`\n]+`/gu, '');
    if (BAD_LINK_TEXT_RE.test(clean)) {
      BAD_LINK_TEXT_RE.lastIndex = 0;
      errors.push(`link-text: line ${item.lineNo} uses non-descriptive link text (e.g. 点击这里 / click here)`);
    }
    for (const pat of FILLER_PATTERNS) {
      if (pat.re.test(clean)) {
        errors.push(`${pat.id}: line ${item.lineNo} contains residual filler/placeholder (${item.text.trim().slice(0, 60)})`);
      }
    }
  }

  // 3. Before vs After protected-content checks
  if (typeof options.beforeMd === 'string') {
    const before = parseBlocks(options.beforeMd);

    if (!options.allowFrontmatterEdits && before.frontmatter !== after.frontmatter) {
      errors.push('protected: YAML frontmatter was modified');
    }

    if (!options.allowCodeEdits) {
      if (before.codeBlocks.length !== after.codeBlocks.length) {
        errors.push(`protected: fenced code block count changed (${before.codeBlocks.length} -> ${after.codeBlocks.length})`);
      } else {
        for (let i = 0; i < before.codeBlocks.length; i += 1) {
          if (before.codeBlocks[i] !== after.codeBlocks[i]) {
            errors.push(`protected: fenced code block #${i + 1} was modified`);
          }
        }
      }
    }

    if (!options.allowLinkEdits) {
      const beforeLinks = extractLinkTargets(before.proseLines);
      const afterLinks = extractLinkTargets(after.proseLines);
      for (const link of beforeLinks) {
        if (!afterLinks.includes(link)) {
          errors.push(`protected: link target "${link}" was removed or altered`);
        }
      }
    }

    if (!options.allowHeadingEdits) {
      const beforeHeadings = extractHeadings(before.proseLines);
      if (beforeHeadings.length !== headings.length) {
        errors.push(`protected: heading count changed (${beforeHeadings.length} -> ${headings.length})`);
      } else {
        for (let i = 0; i < beforeHeadings.length; i += 1) {
          if (beforeHeadings[i].level !== headings[i].level || beforeHeadings[i].title !== headings[i].title) {
            errors.push(`protected: heading #${i + 1} changed ("${beforeHeadings[i].title}" -> "${headings[i].title}")`);
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

async function main() {
  const args = process.argv.slice(2);
  let afterPath = null;
  let beforePath = null;
  let allowCodeEdits = false;
  let allowLinkEdits = false;
  let allowHeadingEdits = false;
  let allowFrontmatterEdits = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--before' && args[i + 1]) beforePath = args[++i];
    else if (arg === '--after' && args[i + 1]) afterPath = args[++i];
    else if (arg === '--allow-code-edits') allowCodeEdits = true;
    else if (arg === '--allow-link-edits') allowLinkEdits = true;
    else if (arg === '--allow-heading-edits') allowHeadingEdits = true;
    else if (arg === '--allow-frontmatter-edits') allowFrontmatterEdits = true;
    else if (!arg.startsWith('-') && !afterPath) afterPath = arg;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (!afterPath) {
    console.error('Usage: node check-doc.mjs [--before <orig.md>] [--after] <doc.md> [--allow-code-edits] [--allow-link-edits] [--allow-heading-edits] [--allow-frontmatter-edits]');
    process.exit(2);
  }

  const afterMd = await readFile(afterPath, 'utf8');
  const beforeMd = beforePath ? await readFile(beforePath, 'utf8') : undefined;
  const result = checkDoc(afterMd, {
    beforeMd,
    allowCodeEdits,
    allowLinkEdits,
    allowHeadingEdits,
    allowFrontmatterEdits,
  });
  console.log(JSON.stringify({ path: afterPath, ...result }, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
