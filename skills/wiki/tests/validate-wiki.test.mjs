import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { scanWiki, validateWiki } from '../scripts/wiki-tool.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('validates the real repository docs/wiki directory', async () => {
  const res = await validateWiki(path.join(repoRoot, 'docs/wiki'));
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('scans paths and first-line summaries without needing full body', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'wiki-scan-'));
  try {
    await mkdir(path.join(tmp, 'ipc-conventions'), { recursive: true });
    await writeFile(
      path.join(tmp, 'ipc-conventions/ipc-conventions.md'),
      '> 摘要：本目录维护桌面端 IPC 频道命名与通信约定。\n\n# IPC 约定\n\n正文内容。\n',
      'utf8',
    );
    await writeFile(
      path.join(tmp, 'ipc-conventions/channel-naming.md'),
      '> 摘要：本页维护桌面端 IPC 频道命名规范。\n\n# 频道命名规范\n\n使用 wm.<domain>.<action>。\n',
      'utf8',
    );

    const rows = await scanWiki(tmp);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].path, 'ipc-conventions/channel-naming.md');
    assert.equal(rows[0].summary, '本页维护桌面端 IPC 频道命名规范。');

    const res = await validateWiki(tmp);
    assert.equal(res.ok, true, res.errors.join('\n'));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('rejects missing topic overview page, bad naming, missing summary, and placeholders', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'wiki-bad-'));
  try {
    await mkdir(path.join(tmp, 'BadTopic'), { recursive: true });
    await writeFile(
      path.join(tmp, 'BadTopic/My_Page.md'),
      '# [页面标题]\n\n没有首行摘要。\n',
      'utf8',
    );
    const res = await validateWiki(tmp);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('directory "BadTopic" must be lowercase kebab-case')));
    assert.ok(res.errors.some((e) => e.includes('missing same-named overview page')));
    assert.ok(res.errors.some((e) => e.includes('file "BadTopic/My_Page.md" must be lowercase kebab-case')));
    assert.ok(res.errors.some((e) => e.startsWith('summary:')));
    assert.ok(res.errors.some((e) => e.startsWith('placeholder:')));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
