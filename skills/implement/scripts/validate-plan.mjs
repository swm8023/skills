#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const REQUIRED_META = ['Goal', 'Scope Source', 'Architecture', 'Tech Stack', 'Verification'];
const PLAN_PATH_RE = /(?:^|\/)docs\/plans\/\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\/plan-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u;
export const PLAN_BANNER = '> **For agentic workers:** REQUIRED SKILL: Use implement to execute this plan task-by-task. Respect the handed-off git_state: inherit prepared, otherwise prepare; use git-workflow for checkpoint/finalize. Steps use checkbox (`- [ ]`) syntax for tracking.';

const BANNED_PHRASES = [
  /\bTBD\b/iu, /\bTODO\b/iu, /\bimplement later\b/iu, /\bfill in details\b/iu,
  /\badd appropriate error handling\b/iu, /\badd validation\b/iu, /\bhandle edge cases\b/iu,
  /\bwrite tests for the above\b/iu, /\bsimilar to Task\s+\d+\b/iu, /待定|待补充|待确认/u,
];
const TEMPLATE_BRACKET_RE = /\[(?:Feature Name|One sentence[^\]]*|Approved spec path[^\]]*|2-3 sentences[^\]]*|Key technologies[^\]]*|Primary commands[^\]]*|Component or Behavior|Specific observable result|exact command)\]/u;
const TEMPLATE_PATH_RE = /\b(?:exact\/path\/to\/|tests\/exact\/path\/to\/|tests\/path\/test\.py)|<(?:YYYY-MM-DD|slug|part|path|file|command)>/u;
const CHECKBOX_RE = /^-\s+\[[ xX]\]\s+\S/u;
const VALIDATION_RE = /\b(?:run|verify|confirm|check)\b|运行|验证|检查|重跑/iu;

// Only structural Markdown is parsed; code samples cannot supply headers or tasks.
function structuralLines(markdown, errors) {
  let fence = null;
  const result = [];
  const source = markdown.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < source.length; i += 1) {
    const text = source[i];
    const marker = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = { char: marker[1][0], length: marker[1].length, line: i + 1 };
      continue;
    }
    result.push({ lineNo: i + 1, text });
  }
  if (fence) errors.push(`fence: line ${fence.line} is unclosed; close the code fence before validating`);
  return result;
}

// Paths may legitimately contain a TODO basename; standalone TODO is unfinished prose.
function placeholderText(text) {
  return text.replace(/(?:[\w.-]+[\/\\])+[\w.-]+/gu, (token) => TEMPLATE_PATH_RE.test(token) ? token : '');
}

export function validatePlanContent(markdown, options = {}) {
  const errors = [];
  const lines = structuralLines(markdown, errors);
  if (options.filePath && options.checkFilename !== false) {
    const normalized = options.filePath.replace(/\\/g, '/');
    if ((options.checkFilename === true || /(?:^|\/)docs\/plans\//u.test(normalized)) && !PLAN_PATH_RE.test(normalized)) {
      errors.push(`path: "${normalized}" must match docs/plans/YYYY-MM-DD-<slug>/plan-<name>.md`);
    }
  }

  const h1s = lines.filter(({ text }) => /^#\s+\S/u.test(text));
  if (h1s.length !== 1) errors.push(`header: expected exactly 1 H1 title, found ${h1s.length}`);
  if (!/^#\s+\S/u.test(lines.find(({ text }) => text.trim())?.text ?? '')) {
    errors.push('header: start the plan with its H1 title');
  }
  const tasks = lines.filter(({ text }) => /^###\s+Task\s+\d+\s*:/u.test(text));
  const header = lines.filter(({ lineNo }) => lineNo < (tasks[0]?.lineNo ?? Infinity)).slice(0, 30);
  const banner = header.find(({ text }) => /^>\s*\*\*For agentic workers:\*\*/u.test(text))?.text ?? '';
  const bannerTokens = ['implement', 'git_state', 'inherit prepared', 'otherwise prepare', 'git-workflow', 'checkpoint', 'finalize'];
  if (bannerTokens.some((token) => !banner.includes(token))) {
    errors.push('header: missing required "> **For agentic workers:**" contract; use --template for implement, git_state inheritance and git-workflow');
  }
  for (const field of REQUIRED_META) {
    const matches = header.filter(({ text }) => text.startsWith(`**${field}:**`));
    if (matches.length !== 1 || !matches[0].text.slice(`**${field}:**`.length).trim().replace(/`/gu, '').trim()) {
      errors.push(`header: missing required "**${field}:** <value>" or duplicate field; fill it once before tasks`);
    }
  }

  if (!tasks.length) errors.push('tasks: plan must contain at least one "### Task N: <title>" section');
  const numbers = new Set();
  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index];
    const match = task.text.match(/^###\s+Task\s+(\d+)\s*:\s*(.*)$/u);
    const number = Number(match[1]);
    if (numbers.has(number) || !match[2].trim()) errors.push(`tasks: line ${task.lineNo} needs a unique Task number and a nonempty title`);
    numbers.add(number);
    const body = lines.filter(({ lineNo }) => lineNo > task.lineNo && lineNo < (tasks[index + 1]?.lineNo ?? Infinity));
    const label = task.text.trim();
    const fileStart = body.findIndex(({ text }) => /^\*\*Files:\*\*\s*$/u.test(text));
    if (fileStart === -1) errors.push(`task(${label}): missing "**Files:**" section`);
    const fileTail = fileStart < 0 ? [] : body.slice(fileStart + 1);
    const fileEnd = fileTail.findIndex(({ text }) => /^\*\*\S/u.test(text) || CHECKBOX_RE.test(text));
    const fileLines = fileEnd < 0 ? fileTail : fileTail.slice(0, fileEnd);
    if (!fileLines.some(({ text }) => /^-\s+(?:Create|Modify|Test\/Verify):\s+`[^`\n]*\S[^`\n]*`/u.test(text))) {
      errors.push(`files: ${label} needs a Create, Modify or Test/Verify bullet with a concrete backtick path or command`);
    }
    const acceptance = body.find(({ text }) => /^\*\*Acceptance:\*\*/u.test(text));
    if (!acceptance?.text.slice('**Acceptance:**'.length).trim().replace(/`/gu, '').trim()) {
      errors.push(`task(${label}): missing "**Acceptance:** <observable result>"`);
    }
    const stepIndexes = body.flatMap(({ text }, i) => CHECKBOX_RE.test(text) ? [i] : []);
    if (!stepIndexes.length) errors.push(`task(${label}): missing checkbox steps ("- [ ] ...")`);
    const checkpoints = stepIndexes.filter((i) => /\bcheckpoint\b/iu.test(body[i].text));
    if (!checkpoints.length) errors.push(`checkpoint: ${label}: missing git checkpoint step; put it in a checkbox step`);
    for (const checkpoint of checkpoints) {
      const priorSteps = stepIndexes.filter((i) => i < checkpoint);
      const verification = priorSteps.some((start) => {
        const end = stepIndexes.find((i) => i > start) ?? body.length;
        return VALIDATION_RE.test(body.slice(start, end).map(({ text }) => text).join('\n'));
      });
      if (!verification) errors.push(`checkpoint: ${label} needs a verification step before each checkpoint`);
    }
  }

  for (const { lineNo, text } of lines) {
    const clean = placeholderText(text);
    for (const re of BANNED_PHRASES) {
      if (re.test(clean)) errors.push(`placeholder: line ${lineNo} matches banned phrase ${re}; supply concrete behavior, code or assertions`);
    }
    if (TEMPLATE_BRACKET_RE.test(text)) errors.push(`placeholder: line ${lineNo} contains unreplaced template bracket token; fill it with task-specific content`);
    if (TEMPLATE_PATH_RE.test(text)) errors.push(`placeholder: line ${lineNo} contains a template path; replace it with an actual path or command`);
  }
  return { ok: errors.length === 0, errors };
}

export function createPlanTemplate() {
  const hints = ['One sentence describing what this builds', 'Approved spec path or source note', '2-3 sentences about approach', 'Key technologies/libraries', 'Primary commands or checks'];
  return [
    '# [Feature Name] Implementation Plan', '', PLAN_BANNER, '',
    ...REQUIRED_META.flatMap((field, i) => [`**${field}:** [${hints[i]}]`, '']), '---', '',
    '### Task 1: [Component or Behavior]', '', '**Files:**', '- Modify: `exact/path/to/file.ext`', '',
    '**Acceptance:** [Specific observable result]', '',
    '- [ ] Define the verification method and baseline', '- [ ] Implement the task',
    '- [ ] Run: `[exact command]`; record the expected result and regression checks',
    '- [ ] Git checkpoint via `git-workflow`; record hash + subject or skip reason', '',
  ].join('\n');
}

export async function runPlanCli(args, io = {}) {
  const write = io.write ?? console.log;
  const error = io.error ?? console.error;
  if (args.length === 1 && args[0] === '--template') {
    write(createPlanTemplate());
    return 0;
  }
  let inputPath = null;
  let checkFilename;
  for (const arg of args) {
    if (arg === '--check-filename') checkFilename = true;
    else if (arg === '--no-check-filename') checkFilename = false;
    else if (!arg.startsWith('-') && !inputPath) inputPath = arg;
    else {
      error(`Unknown or extra argument: ${arg}`);
      return 2;
    }
  }
  if (!inputPath) {
    error('Usage: node validate-plan.mjs <plan.md> [--check-filename|--no-check-filename] OR --template');
    return 2;
  }
  try {
    const content = await readFile(inputPath, 'utf8');
    const result = validatePlanContent(content, { filePath: inputPath, checkFilename });
    write(JSON.stringify({ path: inputPath, ...result }, null, 2));
    return result.ok ? 0 : 1;
  } catch (cause) {
    error(`Cannot read plan: ${cause.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runPlanCli(process.argv.slice(2));
}
