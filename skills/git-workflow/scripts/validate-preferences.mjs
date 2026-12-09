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

export function parsePreferences(markdown) {
  const fields = {};
  for (const rawLine of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    const m = line.match(/^-\s*([^：:]+)[：:]\s*(.+)$/u);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim();
    if (REQUIRED_ITEMS.includes(key)) {
      fields[key] = val;
    }
  }
  return fields;
}

export function validatePreferencesContent(markdown) {
  const errors = [];
  const conflicts = [];
  const fields = parsePreferences(markdown);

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
    if (/YYYY-MM-DD/u.test(fields['最后更新']) || !DATE_RE.test(fields['最后更新'])) {
      errors.push(`date: "最后更新" must be YYYY-MM-DD, got "${fields['最后更新']}"`);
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
    const cleanupDeletesBase = new RegExp(`删除[^；;。]*\`?${baselineBranch}\`?(?!.*永不|.*不删除)`, 'u').test(fields['Cleanup'])
      && !/永不删除基线|不删除基线/u.test(fields['Cleanup'])
      && !/合入并\s*push\s*`?main`?\s*后/u.test(fields['Cleanup']);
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

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    console.error('Usage: node validate-preferences.mjs <path/to/docs/user/git-preferences.md>');
    process.exit(2);
  }
  let content;
  try {
    content = await readFile(inputPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      console.log(JSON.stringify({ ok: false, exists: false, errors: ['missing-file: preferences file does not exist'], conflicts: [] }, null, 2));
      process.exit(1);
    }
    throw err;
  }
  const result = validatePreferencesContent(content);
  console.log(JSON.stringify({ path: inputPath, exists: true, ok: result.ok, errors: result.errors, conflicts: result.conflicts }, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
