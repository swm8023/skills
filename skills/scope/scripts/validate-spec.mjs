#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_H2 = ['目标', '决策基线', '设计视图', '验收'];
const REQUIRED_BASELINE_H3 = ['需求决策', '技术决策'];
const REQUIRED_DESIGN_H3 = ['功能设计', '技术设计', '预估改动面'];
const REQUIRED_TECH_H4 = ['整体方案', '实现流程'];

const HEADER_GEN_RE = /^> 由 scope skill 于 \d{4}-\d{2}-\d{2} 生成$/u;
const HEADER_STATUS_RE = /^> 状态：(待批准|已批准 \d{4}-\d{2}-\d{2})$/u;
const HEADER_READER_RE = /^> 读者：.+$/u;
const SPEC_FILENAME_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u;

const PLACEHOLDER_TOKEN_RE = /\b(?:TBD|TODO)\b|待定|待补充|待确认/iu;
const TEMPLATE_ANGLE_RE = /<[^<>\n`]{1,40}>/gu;
const PLAN_LEAK_RE = /^(?:- \[ \] \*\*Step\b|### Task \d+:)/u;

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function stripCodeFences(markdown, errors) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence || fenceMatch) {
      if (fenceMatch && !fence) {
        fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length, lineNo: i + 1 };
      } else if (fenceMatch && fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length && fenceMatch[2].trim() === '') {
        fence = null;
      }
      out.push({ lineNo: i + 1, text: '', raw: line, inFence: true });
      continue;
    }
    out.push({ lineNo: i + 1, text: fence ? '' : line, raw: line, inFence: Boolean(fence) });
  }
  if (fence) errors.push(`fence: line ${fence.lineNo} must close with the same marker and at least ${fence.length} characters`);
  return out;
}

function stripInlineCode(text) {
  return text.replace(/`[^`\n]+`/gu, '');
}

function parseHeadings(lines) {
  const headings = [];
  for (const item of lines) {
    if (item.inFence) continue;
    const match = item.text.match(/^(#{1,4})\s+(.+?)\s*$/u);
    if (match) {
      headings.push({
        level: match[1].length,
        title: match[2],
        lineNo: item.lineNo,
      });
    }
  }
  return headings;
}

function sliceSection(lines, startLineNo, endLineNo) {
  return lines.filter((item) => item.lineNo > startLineNo && (!endLineNo || item.lineNo < endLineNo));
}

export function validateSpecContent(markdown, options = {}) {
  const errors = [];
  const lines = stripCodeFences(markdown, errors);
  const nonEmptyTop = lines.filter((l) => !l.inFence && l.text.trim() !== '').slice(0, 6);

  // 1. Filename check when requested or path looks like docs/scope/
  if (options.filePath && options.checkFilename !== false) {
    const normalized = options.filePath.replace(/\\/g, '/');
    if (options.checkFilename === true || /(?:^|\/)docs\/scope\/[^/]+$/u.test(normalized)) {
      const base = path.basename(normalized);
      if (!SPEC_FILENAME_RE.test(base) || !isDate(base.slice(0, 10))) {
        errors.push(`filename: "${base}" must match YYYY-MM-DD-<kebab-case-slug>.md`);
      }
    }
  }

  // 2. Header metadata
  const headerLines = nonEmptyTop.filter((l) => l.text.startsWith('> ')).map((l) => l.text.trim());
  if (!headerLines.some((l) => HEADER_GEN_RE.test(l))) {
    errors.push('header: missing "> 由 scope skill 于 YYYY-MM-DD 生成"');
  }
  if (!headerLines.some((l) => HEADER_STATUS_RE.test(l))) {
    errors.push('header: missing "> 状态：待批准" or "> 状态：已批准 YYYY-MM-DD"');
  }
  if (!headerLines.some((l) => HEADER_READER_RE.test(l))) {
    errors.push('header: missing "> 读者：..."');
  }
  if (options.requireApproved && !headerLines.some((l) => /^> 状态：已批准 \d{4}-\d{2}-\d{2}$/u.test(l))) {
    errors.push('header: expected approved status "> 状态：已批准 YYYY-MM-DD"');
  }
  for (const prefix of ['> 由 scope skill 于 ', '> 状态：', '> 读者：']) {
    if (headerLines.filter((line) => line.startsWith(prefix)).length > 1) {
      errors.push(`header: keep one authoritative metadata line for "${prefix}"`);
    }
  }
  for (const line of headerLines) {
    if (HEADER_GEN_RE.test(line) || HEADER_STATUS_RE.test(line)) {
      const date = line.match(/\d{4}-\d{2}-\d{2}/u)?.[0];
      if (date && !isDate(date)) errors.push(`header: "${date}" must be a real YYYY-MM-DD date`);
    }
  }

  // 3. Heading structure
  const headings = parseHeadings(lines);
  // Count schema sections at their own level; a topic may share a section's words.
  const requiredGroups = [[2, REQUIRED_H2], [3, [...REQUIRED_BASELINE_H3, ...REQUIRED_DESIGN_H3]], [4, REQUIRED_TECH_H4]];
  for (const [level, titles] of requiredGroups) {
    for (const title of titles) {
      if (headings.filter((h) => h.level === level && h.title === title).length > 1) {
        errors.push(`headings: keep one authoritative section for "${title}"`);
      }
    }
  }
  const h1s = headings.filter((h) => h.level === 1);
  if (h1s.length !== 1) {
    errors.push(`headings: expected exactly 1 H1 title, found ${h1s.length}`);
  }

  const h2s = headings.filter((h) => h.level === 2);
  const h2Titles = h2s.map((h) => h.title);
  for (const req of REQUIRED_H2) {
    if (!h2Titles.includes(req)) {
      errors.push(`headings: missing required H2 "## ${req}"`);
    }
  }

  const findHeading = (level, title, afterLine = 0, beforeLine = Infinity) =>
    headings.find((h) => h.level === level && h.title === title && h.lineNo > afterLine && h.lineNo < beforeLine);
  const nextHeadingAtOrAbove = (level, afterLine) =>
    headings.find((h) => h.level <= level && h.lineNo > afterLine);

  const baselineH2 = findHeading(2, '决策基线');
  if (baselineH2) {
    const end = nextHeadingAtOrAbove(2, baselineH2.lineNo)?.lineNo ?? Infinity;
    for (const sub of REQUIRED_BASELINE_H3) {
      if (!findHeading(3, sub, baselineH2.lineNo, end)) {
        errors.push(`headings: missing "### ${sub}" under "## 决策基线"`);
      }
    }
  }

  const designH2 = findHeading(2, '设计视图');
  if (designH2) {
    const designEnd = nextHeadingAtOrAbove(2, designH2.lineNo)?.lineNo ?? Infinity;
    for (const sub of REQUIRED_DESIGN_H3) {
      if (!findHeading(3, sub, designH2.lineNo, designEnd)) {
        errors.push(`headings: missing "### ${sub}" under "## 设计视图"`);
      }
    }
    const techH3 = findHeading(3, '技术设计', designH2.lineNo, designEnd);
    if (techH3) {
      const techEnd = nextHeadingAtOrAbove(3, techH3.lineNo)?.lineNo ?? designEnd;
      for (const sub of REQUIRED_TECH_H4) {
        if (!findHeading(4, sub, techH3.lineNo, techEnd)) {
          errors.push(`headings: missing "#### ${sub}" under "### 技术设计"`);
        }
      }
    }
  }

  // 4. Empty required sections & acceptance format
  for (const h of headings) {
    if (h.level === 2 && ['目标', '验收'].includes(h.title)) {
      const end = nextHeadingAtOrAbove(2, h.lineNo)?.lineNo;
      const body = sliceSection(lines, h.lineNo, end).filter((l) => !l.inFence && l.text.trim() !== '' && !/^#{1,6}\s/u.test(l.text));
      if (body.length === 0) {
        errors.push(`section: "## ${h.title}" must not be empty`);
      }
    }
    if (h.level === 3 && ['需求决策', '技术决策', '功能设计', '预估改动面'].includes(h.title)) {
      const end = nextHeadingAtOrAbove(3, h.lineNo)?.lineNo;
      const body = sliceSection(lines, h.lineNo, end).filter((l) => !l.inFence && l.text.trim() !== '' && !/^#{1,6}\s/u.test(l.text));
      if (body.length === 0) {
        errors.push(`section: "### ${h.title}" must not be empty`);
      }
    }
    if (h.level === 4 && REQUIRED_TECH_H4.includes(h.title)) {
      const end = nextHeadingAtOrAbove(4, h.lineNo)?.lineNo;
      const body = sliceSection(lines, h.lineNo, end).filter((l) => !l.inFence && l.text.trim() !== '' && !/^#{1,6}\s/u.test(l.text));
      if (body.length === 0) errors.push(`section: "#### ${h.title}" must contain design prose`);
    }
  }

  const acceptH2 = findHeading(2, '验收');
  if (acceptH2) {
    const end = nextHeadingAtOrAbove(2, acceptH2.lineNo)?.lineNo;
    const bullets = sliceSection(lines, acceptH2.lineNo, end).filter((l) => !l.inFence && /^\s*-\s+/u.test(l.text));
    if (bullets.length === 0) {
      errors.push('acceptance: "## 验收" must list at least one "- <场景或约束 → 可观察结果；验证证据>" item');
    }
    for (const b of bullets) {
      const content = b.text.replace(/^\s*-\s+/u, '');
      const arrow = /→|->/u.exec(content);
      const scenario = arrow ? content.slice(0, arrow.index).trim() : '';
      const afterArrow = arrow ? content.slice(arrow.index + arrow[0].length).trim() : '';
      // Preserve keyword evidence syntax accepted by the original API.
      const evidenceMarker = /[；;]/u.exec(afterArrow) ?? /(?:为证据|验证|单测|测试|核查|检查|证据)/u.exec(afterArrow);
      const outcome = evidenceMarker ? afterArrow.slice(0, evidenceMarker.index).trim() : '';
      const evidence = evidenceMarker ? afterArrow.slice(evidenceMarker.index + evidenceMarker[0].length).trim() : '';
      if (!scenario || !outcome || !evidence) {
        errors.push(`acceptance: line ${b.lineNo} must follow "<场景或约束 → 可观察结果；验证证据>"`);
      }
    }
  }

  // 5. Placeholders & plan-level task leaks
  for (const item of lines) {
    if (item.inFence || item.text.trim() === '') continue;
    const clean = stripInlineCode(item.text);
    if (PLACEHOLDER_TOKEN_RE.test(clean)) {
      errors.push(`placeholder: line ${item.lineNo} contains unresolved marker (${item.text.trim().slice(0, 60)})`);
    }
    const angleMatches = clean.match(TEMPLATE_ANGLE_RE) ?? [];
    for (const tok of angleMatches) {
      if (/^<(?:https?:\/\/|mailto:|br\s*\/?>)/iu.test(tok)) continue;
      if (/[\u4e00-\u9fff]|YYYY-MM-DD|slug/u.test(tok)) {
        errors.push(`placeholder: line ${item.lineNo} contains unreplaced template token "${tok}"`);
      }
    }
    if (PLAN_LEAK_RE.test(item.text.trim())) {
      errors.push(`plan-leak: line ${item.lineNo} looks like plan-level task breakdown instead of spec design`);
    }
  }

  return { ok: errors.length === 0, errors };
}

async function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let requireApproved = false;
  let checkFilename = undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--approved') {
      requireApproved = true;
    } else if (arg === '--check-filename') {
      checkFilename = true;
    } else if (arg === '--no-check-filename') {
      checkFilename = false;
    } else if (!arg.startsWith('-')) {
      inputPath = arg;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (!inputPath) {
    console.error('Usage: node validate-spec.mjs <spec.md> [--approved] [--check-filename]');
    process.exit(2);
  }

  const content = await readFile(inputPath, 'utf8');
  const result = validateSpecContent(content, {
    filePath: inputPath,
    requireApproved,
    checkFilename,
  });

  console.log(JSON.stringify({ path: inputPath, ...result }, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
