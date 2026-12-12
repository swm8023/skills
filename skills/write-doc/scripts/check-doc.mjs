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
  const lineOffset = frontmatter === null ? 0 : md.replace(/\r\n/g, '\n').split('\n').length - lines.length;
  const codeBlocks = [];
  const proseLines = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fm = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fm && fm[1][0] === '`' && fm[2].includes('`')) {
      proseLines.push({ lineNo: i + 1 + lineOffset, text: line });
      continue;
    }
    if (fm) {
      const start = i;
      let closed = false;
      while (++i < lines.length) {
        const close = lines[i].match(/^ {0,3}(`+|~+)[ \t]*$/u);
        if (close && close[1][0] === fm[1][0] && close[1].length >= fm[1].length) {
          closed = true;
          break;
        }
      }
      codeBlocks.push(lines.slice(start, Math.min(i + 1, lines.length)).join('\n'));
      if (!closed) return { frontmatter, codeBlocks, proseLines, unclosedFence: start + 1 + lineOffset };
      continue;
    }
    if (/^(?: {4}|\t)/u.test(line) && (i === 0 || !lines[i - 1].trim())) {
      const start = i;
      while (i + 1 < lines.length && (/^(?: {4}|\t)/u.test(lines[i + 1]) || !lines[i + 1].trim())) i += 1;
      let end = i + 1;
      while (end > start && !lines[end - 1].trim()) end -= 1;
      codeBlocks.push(lines.slice(start, end).join('\n'));
      continue;
    }
    proseLines.push({ lineNo: i + 1 + lineOffset, text: line });
  }
  return { frontmatter, codeBlocks, proseLines };
}

function isEscaped(text, index) {
  let slashes = 0;
  while (index > 0 && text[--index] === '\\') slashes += 1;
  return slashes % 2 === 1;
}

function inlineCode(text) {
  const spans = [];
  const runs = [...text.matchAll(/`+/gu)].filter((m) => !isEscaped(text, m.index));
  for (let i = 0; i < runs.length; i += 1) {
    const end = runs.findIndex((m, j) => j > i && m[0].length === runs[i][0].length);
    if (end < 0) continue;
    spans.push({ start: runs[i].index, end: runs[end].index + runs[end][0].length });
    i = end;
  }
  return spans;
}

function maskInlineCode(text) {
  const spans = inlineCode(text);
  let result = '';
  let start = 0;
  for (const span of spans) {
    result += text.slice(start, span.start) + text.slice(span.start, span.end).replace(/[^\n]/gu, ' ');
    start = span.end;
  }
  return result + text.slice(start);
}

function extractHeadings(proseLines) {
  const headings = [];
  for (let i = 0; i < proseLines.length; i += 1) {
    const item = proseLines[i];
    const m = item.text.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/u);
    if (m) headings.push({ level: m[1].length, title: m[2].replace(/[ \t]+#+[ \t]*$/u, ''), lineNo: item.lineNo });
    else if (item.text.trim() && i + 1 < proseLines.length && proseLines[i + 1].lineNo === item.lineNo + 1) {
      const underline = proseLines[i + 1].text.match(/^ {0,3}(=+|-+)[ \t]*$/u);
      if (underline) {
        headings.push({ level: underline[1][0] === '=' ? 1 : 2, title: item.text.trim(), lineNo: item.lineNo });
        i += 1;
      }
    }
  }
  return headings;
}

function extractLinkTargets(proseLines) {
  const targets = [];
  const clean = maskInlineCode(proseLines.map((item) => item.text).join('\n'));
  const definitions = new Map();
  const normalizeLabel = (label) => label.trim().replace(/\s+/gu, ' ').toLowerCase();
  const definitionRE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))/gmu;
  for (const m of clean.matchAll(definitionRE)) {
    const target = m[2] ?? m[3];
    targets.push(target);
    const label = normalizeLabel(m[1]);
    if (!definitions.has(label)) definitions.set(label, target);
  }
  const uses = clean.replace(definitionRE, '');
  for (const m of uses.matchAll(/!?\[([^\]\n]+)\](?:\[([^\]\n]*)\])?(?!\()/gu)) {
    if (isEscaped(uses, m.index)) continue;
    const target = definitions.get(normalizeLabel(m[2] || m[1]));
    if (target !== undefined) targets.push(target);
  }
  for (const m of clean.matchAll(/!?\[[^\]\n]*\]\(/gu)) {
    if (isEscaped(clean, m.index)) continue;
    let i = m.index + m[0].length;
    while (/[ \t]/u.test(clean[i] ?? '') && i < clean.length) i += 1;
    const start = i;
    if (clean[i] === '<') {
      const end = clean.indexOf('>', i + 1);
      if (end >= 0) targets.push(clean.slice(i + 1, end));
    } else {
      let depth = 0;
      for (; i < clean.length; i += 1) {
        if (isEscaped(clean, i)) continue;
        if (clean[i] === '(') depth += 1;
        else if (clean[i] === ')' && depth > 0) depth -= 1;
        else if (clean[i] === ')' || /\s/u.test(clean[i])) break;
      }
      targets.push(clean.slice(start, i));
    }
  }
  for (const m of clean.matchAll(/<(?:https?:\/\/|mailto:)[^<>\s]+>/gu)) targets.push(m[0].slice(1, -1));
  return targets;
}

function compareProtected(before, after, label, errors) {
  const counts = (values) => {
    const map = new Map();
    for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
    return map;
  };
  const left = counts(before);
  const right = counts(after);
  for (const value of new Set([...left.keys(), ...right.keys()])) {
    if (left.get(value) !== right.get(value)) errors.push(`protected: ${label} ${JSON.stringify(value)} changed; restore the original or obtain explicit authorization`);
  }
}

export function checkDoc(afterMd, options = {}) {
  const errors = [];
  const warnings = [];
  const after = parseBlocks(afterMd);
  if (after.unclosedFence) errors.push(`fence: unclosed code fence at line ${after.unclosedFence}; close it before editing prose`);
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
  const maskedLines = maskInlineCode(after.proseLines.map((item) => item.text).join('\n')).split('\n');
  for (const [index, item] of after.proseLines.entries()) {
    const clean = maskedLines[index];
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
            errors.push(`protected: fenced code block #${i + 1} or indented code was modified`);
          }
        }
      }
      const tokens = (doc) => {
        const text = doc.proseLines.map((item) => item.text).join('\n');
        return inlineCode(text).map(({ start, end }) => text.slice(start, end));
      };
      compareProtected(tokens(before), tokens(after), 'inline code', errors);
    }

    if (!options.allowLinkEdits) {
      const beforeLinks = extractLinkTargets(before.proseLines);
      const afterLinks = extractLinkTargets(after.proseLines);
      compareProtected(beforeLinks, afterLinks, 'link target', errors);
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
