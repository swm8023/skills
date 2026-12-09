import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validatePreferencesContent } from '../scripts/validate-preferences.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('accepts the real repository docs/user/git-preferences.md', async () => {
  const content = await readFile(path.join(repoRoot, 'docs/user/git-preferences.md'), 'utf8');
  const res = validatePreferencesContent(content);
  assert.equal(res.ok, true, [...res.errors, ...res.conflicts].join('\n'));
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
