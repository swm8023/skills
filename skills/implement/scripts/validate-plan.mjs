#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_META = ['Goal', 'Scope Source', 'Architecture', 'Tech Stack', 'Verification'];
const PLAN_PATH_RE = /(?:^|\/)docs\/plans\/\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\/plan-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u;

const BANNED_PHRASES = [
  /\bTBD\b/iu,
  /\bTODO\b/iu,
  /\bimplement later\b/iu,
  /\bfill in details\b/iu,
  /\badd appropriate error handling\b/iu,
  /\badd validation\b/iu,
  /\bhandle edge cases\b/iu,
  /\bwrite tests for the above\b/iu,
  /\bsimilar to Task\s+\d+\b/iu,
  /待定|待补充|待确认/u,
];

const TEMPLATE_BRACKET_RE = /\[(?:Feature Name|One sentence[^\]]*|Approved spec path[^\]]*|2-3 sentences[^\]]*|Key technologies[^\]]*|Primary commands[^\]]*|Component or Behavior|Specific observable result|exact command)\]/u;

function stripCodeFences(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const m = line.match(/^(`{3,}|~{3,})/u);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (line.startsWith(fence.repeat(3))) fence = null;
      out.push({ lineNo: i + 1, text: '', inFence: true });
      continue;
    }
    out.push({ lineNo: i + 1, text: fence ? '' : line, inFence: Boolean(fence) });
  }
  return out;
}

function stripInlineCode(text) {
  return text.replace(/`[^`\n]+`/gu, '');
}

export function validatePlanContent(markdown, options = {}) {
  const errors = [];
  const lines = stripCodeFences(markdown);

  // 1. Path convention when under docs/plans/
  if (options.filePath && options.checkFilename !== false) {
    const normalized = options.filePath.replace(/\\/g, '/');
    if (options.checkFilename === true || /(?:^|\/)docs\/plans\//u.test(normalized)) {
      if (!PLAN_PATH_RE.test(normalized)) {
        errors.push(`path: "${normalized}" must match docs/plans/YYYY-MM-DD-<slug>/plan-<name>.md`);
      }
    }
  }

  // 2. Required header & metadata
  const nonFenceLines = lines.filter((l) => !l.inFence);
  const h1s = nonFenceLines.filter((l) => /^#\s+\S/u.test(l.text));
  if (h1s.length !== 1) {
    errors.push(`header: expected exactly 1 H1 title, found ${h1s.length}`);
  }

  const topBlock = nonFenceLines.slice(0, 30).map((l) => l.text).join('\n');
  if (!/^>\s*\*\*For agentic workers:\*\*/mu.test(topBlock) || !/implement/u.test(topBlock) || !/git-workflow/u.test(topBlock)) {
    errors.push('header: missing required "> **For agentic workers:**" banner referencing implement and git-workflow');
  }
  for (const field of REQUIRED_META) {
    const re = new RegExp(`^\\*\\*${field}:\\*\\*\\s+\\S`, 'mu');
    if (!re.test(topBlock)) {
      errors.push(`header: missing required "**${field}:** <value>"`);
    }
  }

  // 3. Tasks structure
  const taskHeaders = nonFenceLines.filter((l) => /^###\s+Task\s+\d+\s*:/u.test(l.text));
  if (taskHeaders.length === 0) {
    errors.push('tasks: plan must contain at least one "### Task N: <title>" section');
  } else {
    for (let idx = 0; idx < taskHeaders.length; idx += 1) {
      const start = taskHeaders[idx].lineNo;
      const end = taskHeaders[idx + 1]?.lineNo ?? Infinity;
      const body = nonFenceLines.filter((l) => l.lineNo > start && l.lineNo < end);
      const bodyText = body.map((l) => l.text).join('\n');
      const label = taskHeaders[idx].text.trim();

      if (!/^\*\*Files:\*\*/mu.test(bodyText)) {
        errors.push(`task(${label}): missing "**Files:**" section`);
      }
      if (!/^\*\*Acceptance:\*\*\s+\S/mu.test(bodyText)) {
        errors.push(`task(${label}): missing "**Acceptance:** <observable result>"`);
      }
      if (!/^-\s+\[[ xX]\]\s+/mu.test(bodyText)) {
        errors.push(`task(${label}): missing checkbox steps ("- [ ] ...")`);
      }
      if (!/checkpoint/iu.test(bodyText)) {
        errors.push(`task(${label}): missing git checkpoint step`);
      }
    }
  }

  // 4. Banned placeholders & vague directives
  for (const item of nonFenceLines) {
    if (!item.text.trim()) continue;
    const clean = stripInlineCode(item.text);
    for (const re of BANNED_PHRASES) {
      if (re.test(clean)) {
        errors.push(`placeholder: line ${item.lineNo} matches banned phrase ${re}`);
      }
    }
    if (TEMPLATE_BRACKET_RE.test(clean)) {
      errors.push(`placeholder: line ${item.lineNo} contains unreplaced template bracket token`);
    }
  }

  return { ok: errors.length === 0, errors };
}

async function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let checkFilename = undefined;

  for (const arg of args) {
    if (arg === '--check-filename') checkFilename = true;
    else if (arg === '--no-check-filename') checkFilename = false;
    else if (!arg.startsWith('-')) inputPath = arg;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (!inputPath) {
    console.error('Usage: node validate-plan.mjs <plan.md> [--check-filename]');
    process.exit(2);
  }

  const content = await readFile(inputPath, 'utf8');
  const result = validatePlanContent(content, { filePath: inputPath, checkFilename });
  console.log(JSON.stringify({ path: inputPath, ...result }, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
