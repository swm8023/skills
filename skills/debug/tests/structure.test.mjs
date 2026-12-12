import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('debug skill references packaged fix-contract validator and required handoff fields', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skill, /scripts\/validate-fix-contract\.mjs/u, 'SKILL.md must reference scripts/validate-fix-contract.mjs');
  for (const key of ['root_cause', 'evidence', 'repro', 'fix_scope', 'acceptance', 'verification', 'risks', 'diagnostic_artifacts']) {
    assert.match(skill, new RegExp(`\\b${key}\\b`, 'u'), `SKILL.md must document ${key}`);
  }
  await access(path.join(skillRoot, 'scripts/validate-fix-contract.mjs'));
});

test('the handoff retains its owner, Git stages and terminal boundary', async () => {
  const text = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const section = text.split('\n').find((line) => line.includes('Git 计划')) ?? '';
  for (const token of ["implement", "prepare", "checkpoint", "finalize"]) {
    const check = (excerpt) => assert.match(excerpt, new RegExp('\\b' + token + '\\b', 'u'), 'restore handoff field ' + token);
    check(section);
    assert.throws(() => check(section.replaceAll(token, 'omitted')), assert.AssertionError);
  }
});
