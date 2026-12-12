import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parsePreferences, runCli, validatePreferencesContent } from '../scripts/validate-preferences.mjs';

const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/preferences.md');
const valid = await readFile(fixturePath, 'utf8');

test('accepts the packaged preferences fixture without a host repository config', () => {
  const res = validatePreferencesContent(valid);
  assert.equal(res.ok, true, [...res.errors, ...res.conflicts].join('\n'));
});

test('initialization template rejects its placeholder and accepts a confirmed date', async () => {
  const reference = await readFile(new URL('../references/preferences-config.md', import.meta.url), 'utf8');
  const template = reference.match(/```markdown\r?\n([\s\S]*?)\r?\n```/u)?.[1];
  assert.ok(template, 'config reference must provide a usable Markdown template');
  const placeholder = validatePreferencesContent(template);
  assert.equal(placeholder.ok, false);
  assert.ok(placeholder.errors.some((e) => e.startsWith('date:')));
  const completed = validatePreferencesContent(template.replace('YYYY-MM-DD', '2026-12-12'));
  assert.equal(completed.ok, true, [...completed.errors, ...completed.conflicts].join('\n'));
});

test('rejects repeated keys instead of silently authorizing the last value', () => {
  for (const extra of ['- Push：永不 push。', '- Push：']) {
    const res = validatePreferencesContent(`${valid}\n${extra}`);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.startsWith('duplicate:') && e.includes('Push')));
  }
});

test('ignores fenced examples and keeps the parsePreferences object API', () => {
  for (const fence of ['```', '~~~~']) {
    const content = `${valid}\n${fence}markdown\n- Push：待确认\n${fence}`;
    assert.equal(validatePreferencesContent(content).ok, true);
    assert.equal(parsePreferences(content).Push, parsePreferences(valid).Push);
    const fencedOnly = validatePreferencesContent(`${fence}markdown\n${valid}\n${fence}`);
    assert.equal(fencedOnly.ok, false);
    assert.ok(fencedOnly.errors.some((e) => e.startsWith('missing:')));
  }
  assert.equal(validatePreferencesContent(valid.replace(/\n/g, '\r\n')).ok, true);
});

test('rejects impossible dates while accepting actual calendar dates', () => {
  for (const date of ['2026-02-29', '2024-02-30', '2026-13-01', '2026-00-10', '0000-01-01']) {
    const res = validatePreferencesContent(valid.replace('2026-12-12', date));
    assert.equal(res.ok, false, date);
    assert.ok(res.errors.some((e) => e.startsWith('date:')), date);
  }
  for (const date of ['2024-02-29', '2000-02-29', '2026-04-30']) {
    assert.equal(validatePreferencesContent(valid.replace('2026-12-12', date)).ok, true, date);
  }
});

test('detects baseline deletion even after a successful main push or a separate denial', () => {
  for (const cleanup of [
    '合入并 push `main` 后，自动删除 `main`。',
    '自动删除 `main`；永不删除基线。',
    '自动删除远端分支 `main`。',
    '自动删除基线分支。',
    '自动删除干净的本地 `main` 分支。',
    '自动删除任务分支和远端 `main`。',
  ]) {
    const res = validatePreferencesContent(valid.replace(/^- Cleanup：.*$/m, `- Cleanup：${cleanup}`));
    assert.equal(res.ok, false, cleanup);
    assert.ok(res.conflicts.some((c) => c.includes('conflict(cleanup-baseline)')), cleanup);
  }
  for (const cleanup of ['永不删除 `main`。', '禁止任何删除基线分支的操作。', '自动删除 `main-task`。', '自动删除任务分支且永不删除 `main`。']) {
    assert.equal(validatePreferencesContent(valid.replace(/^- Cleanup：.*$/m, `- Cleanup：${cleanup}`)).ok, true, cleanup);
  }
});

test('treats baseline branch names as literals rather than regex source', () => {
  for (const branch of ['release/1.2', 'release/[stable]', 'release/(stable)', 'release/$next']) {
    const content = valid.replaceAll('`main`', `\`${branch}\``);
    assert.equal(validatePreferencesContent(content).ok, true, branch);
    const broken = content.replace(/^- Cleanup：.*$/m, `- Cleanup：自动删除 \`${branch}\`。`);
    const res = validatePreferencesContent(broken);
    assert.equal(res.ok, false, branch);
    assert.ok(res.conflicts.some((c) => c.includes('conflict(cleanup-baseline)')), branch);
  }
  const literal = valid.replaceAll('`main`', '`release/1.2`');
  assert.equal(validatePreferencesContent(literal.replace(/^- Cleanup：.*$/m, '- Cleanup：自动删除 `release/1x2`。')).ok, true);
});

test('retains Commit conflicts, explicit merge exceptions, and inapplicable decisions', () => {
  const conflict = validatePreferencesContent(valid.replace(/^- Commit：.*$/m, '- Commit：自动 commit，同时禁止任何 commit。'));
  assert.ok(conflict.conflicts.some((c) => c.includes('conflict(commit)')));
  const exception = valid.replace('合入 `main`', '合入 `develop`（明确例外）');
  assert.equal(validatePreferencesContent(exception).ok, true);
  assert.equal(validatePreferencesContent(valid.replace(/^- Merge：.*$/m, '- Merge：不适用。')).ok, true);
});

test('keeps CLI usage, JSON keys, and success/invalid/missing-file exit codes', async () => {
  const messages = [];
  const errors = [];
  const io = { stdout: (value) => messages.push(value), stderr: (value) => errors.push(value) };
  assert.equal(await runCli([], io), 2);
  assert.match(errors.pop(), /^Usage: node validate-preferences\.mjs/u);
  assert.equal(messages.length, 0);

  assert.equal(await runCli([fixturePath], io), 0);
  assert.deepEqual(JSON.parse(messages.pop()), { path: fixturePath, exists: true, ok: true, errors: [], conflicts: [] });

  const reference = path.resolve(path.dirname(fixturePath), '../../references/preferences-config.md');
  assert.equal(await runCli([reference], io), 1);
  const invalid = JSON.parse(messages.pop());
  assert.equal(invalid.exists, true);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((e) => e.startsWith('missing:')));

  assert.equal(await runCli([`${fixturePath}.absent`], io), 1);
  assert.deepEqual(JSON.parse(messages.pop()), {
    ok: false, exists: false, errors: ['missing-file: preferences file does not exist'], conflicts: [],
  });
});

test('rejects missing keys, 待确认 markers, and unreplaced YYYY-MM-DD', () => {
  const broken = `# Git Preferences
- 基线：使用 \`main\`
- Branch/Worktree：待确认
- Sync：rebase
- Commit：自动 commit
- Merge：不创建 PR
- Push：finalize 时 push
- 最后更新：YYYY-MM-DD。`;
  const res = validatePreferencesContent(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('"Cleanup"')));
  assert.ok(res.errors.some((e) => e.startsWith('unresolved:') && e.includes('Branch/Worktree')));
  assert.ok(res.errors.some((e) => e.startsWith('date:')));
});

test('detects merge-target vs baseline conflict and mutually exclusive cleanup rules', () => {
  const conflicting = `# Git Preferences
- 基线：使用 \`main\`，禁止任何删除基线分支的操作。
- Branch/Worktree：沿用当前分支。
- Sync：prepare 时同步。
- Commit：验证通过后自动 commit。
- Merge：任务完成后自动合入 \`develop\`。
- Push：finalize 时 push。
- Cleanup：自动删除任务分支，同时始终保留全部。
- 最后更新：2026-12-10。`;
  const res = validatePreferencesContent(conflicting);
  assert.equal(res.ok, false);
  assert.ok(res.conflicts.some((c) => c.includes('conflict(merge-baseline)')));
  assert.ok(res.conflicts.some((c) => c.includes('conflict(cleanup)')));
});
