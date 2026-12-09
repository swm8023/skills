import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('scope skill references packaged validator script and evals exist', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skill, /scripts\/validate-spec\.mjs/u, 'SKILL.md must reference scripts/validate-spec.mjs');
  await access(path.join(skillRoot, 'scripts/validate-spec.mjs'));
  await access(path.join(skillRoot, 'evals/evals.json'));
});
