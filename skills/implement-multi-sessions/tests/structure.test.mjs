import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('implement-multi-sessions references packaged DAG validator and openai metadata', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skill, /scripts\/validate-dag\.mjs/u, 'SKILL.md must reference scripts/validate-dag.mjs');
  assert.match(skill, /approved-task/u, 'SKILL.md must hand off approved-task to implement');
  assert.match(skill, /worktree/u, 'SKILL.md must specify worktree isolation mode');
  assert.match(skill, /shared-workspace/u, 'SKILL.md must specify shared-workspace isolation mode');
  assert.match(skill, /wait/u, 'SKILL.md must coordinate via async wait');
  await access(path.join(skillRoot, 'scripts/validate-dag.mjs'));
  await access(path.join(skillRoot, 'agents/openai.yaml'));
});

test('stage 4 preserves terminal verification and git-workflow finalize boundary', async () => {
  const text = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const section = text.slice(text.indexOf('## 阶段 4'));
  for (const token of ['finalize', 'blocked', 'complete']) {
    assert.match(section, new RegExp(`\\b${token}\\b`, 'u'), `missing terminal token ${token}`);
  }
});
