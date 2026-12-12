#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const REQUIRED_ITEMS = [
  '基线',
  'Branch/Worktree',
  'Sync',
  'Commit',
  'Merge',
  'Push',
  'Cleanup',
  '最后更新',
];

const UNRESOLVED_RE = /待确认|待定|待补充|\b(?:TBD|TODO)\b/iu;
const DATE_RE = /^\d{4}-\d{2}-\d{2}[。.]?$/u;

function preferenceEntries(markdown) {
  const entries = [];
  let fence = null;
  for (const rawLine of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    const marker = line.match(/^(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    const m = line.match(/^-\s*([^：:]+)[：:]\s*(.*)$/u);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim();
    if (REQUIRED_ITEMS.includes(key)) {
      entries.push([key, val]);
    }
  }
  return entries;
}

export function parsePreferences(markdown) {
  return Object.fromEntries(preferenceEntries(markdown));
}

function isCalendarDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deletesBaseline(cleanup, baseline) {
  const target = new RegExp('(?:`' + escapeRegex(baseline) + '`|(?<![A-Za-z0-9_./-])' + escapeRegex(baseline) + '(?![A-Za-z0-9_./-])|基线(?:分支)?)', 'u');
  for (const clause of cleanup.split(/[，,；;。\n]/u)) {
    for (const deletion of clause.matchAll(/删除\s*/gu)) {
      const prefix = clause.slice(0, deletion.index);
      if (/(?:永不|不|禁止(?:任何)?|不得|不能|不要|勿)\s*$/u.test(prefix)) continue;
      const remaining = clause.slice(deletion.index + deletion[0].length);
      const nextDeletion = remaining.search(/(?:永不|禁止(?:任何)?|不得|不能|不要|勿|不)?(?:自动)?删除/u);
      const action = nextDeletion < 0 ? remaining : remaining.slice(0, nextDeletion);
      if (target.test(action)) return true;
    }
  }
  return false;
}

export function validatePreferencesContent(markdown) {
  const errors = [];
  const conflicts = [];
  const fields = parsePreferences(markdown);

  const seen = new Set();
  for (const [key] of preferenceEntries(markdown)) {
    if (seen.has(key)) errors.push(`duplicate: "${key}" must appear only once; combine the decision into one field`);
    seen.add(key);
  }

  for (const key of REQUIRED_ITEMS) {
    if (!fields[key]) {
      errors.push(`missing: required preference "${key}" is missing`);
    }
  }

  for (const [key, val] of Object.entries(fields)) {
    if (UNRESOLVED_RE.test(val)) {
      errors.push(`unresolved: "${key}" contains unresolved marker (${val.slice(0, 50)})`);
    }
  }

  if (fields['最后更新']) {
    if (!isCalendarDate(fields['最后更新'])) {
      errors.push(`date: "最后更新" must be a real YYYY-MM-DD calendar date, got "${fields['最后更新']}"`);
    }
  }

  // Conflict check 1: Merge target mismatch vs baseline
  const baseMatch = fields['基线']?.match(/`([^`]+)`/u);
  const baselineBranch = baseMatch ? baseMatch[1] : null;
  if (baselineBranch && fields['Merge']) {
    const mergeTargets = [...fields['Merge'].matchAll(/(?:合入|合并到|合回)\s*`([^`]+)`/gu)].map((m) => m[1]);
    for (const target of mergeTargets) {
      if (target !== baselineBranch && !/例外|除非/u.test(fields['Merge'])) {
        conflicts.push(`conflict(merge-baseline): Merge targets "${target}" but baseline is "${baselineBranch}" without explicit exception`);
      }
    }
  }

  // Conflict check 2: Cleanup deletes baseline while baseline forbids deletion
  if (baselineBranch && fields['基线'] && fields['Cleanup']) {
    const forbidDelBase = /禁止.*删除基线|永不删除基线/u.test(fields['基线']);
    const cleanupDeletesBase = deletesBaseline(fields['Cleanup'], baselineBranch);
    if (forbidDelBase && cleanupDeletesBase) {
      conflicts.push(`conflict(cleanup-baseline): Cleanup appears to delete baseline "${baselineBranch}" which is forbidden`);
    }
  }

  // Conflict check 3: Mutually exclusive Commit / Cleanup rules
  if (fields['Commit'] && /自动\s*commit/iu.test(fields['Commit']) && /禁止\s*(?:任何)?\s*commit|永不\s*commit/iu.test(fields['Commit'])) {
    conflicts.push('conflict(commit): Commit contains mutually exclusive auto-commit and forbid-commit rules');
  }
  if (fields['Cleanup'] && /自动删除.*(?:分支|worktree)/iu.test(fields['Cleanup']) && /始终保留全部|永不删除任何分支/u.test(fields['Cleanup'])) {
    conflicts.push('conflict(cleanup): Cleanup contains mutually exclusive delete and always-preserve rules');
  }

  return {
    ok: errors.length === 0 && conflicts.length === 0,
    errors,
    conflicts,
    fields,
  };
}

export async function runCli(args, io = {}) {
  const inputPath = args[0];
  const output = io.stdout ?? ((text) => console.log(text));
  const error = io.stderr ?? ((text) => console.error(text));
  if (!inputPath) {
    error('Usage: node validate-preferences.mjs <path/to/docs/user/git-preferences.md>');
    return 2;
  }
  let content;
  try {
    content = await readFile(inputPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      output(JSON.stringify({ ok: false, exists: false, errors: ['missing-file: preferences file does not exist'], conflicts: [] }, null, 2));
      return 1;
    }
    throw err;
  }
  const result = validatePreferencesContent(content);
  output(JSON.stringify({ path: inputPath, exists: true, ok: result.ok, errors: result.errors, conflicts: result.conflicts }, null, 2));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}
