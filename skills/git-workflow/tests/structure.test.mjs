import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('git-workflow skill references packaged validator and cold-path config reference', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skill, /scripts\/validate-preferences\.mjs/u, 'SKILL.md must reference scripts/validate-preferences.mjs');
  assert.match(skill, /references\/preferences-config\.md/u, 'SKILL.md must reference references/preferences-config.md');
  await access(path.join(skillRoot, 'scripts/validate-preferences.mjs'));
  await access(path.join(skillRoot, 'references/preferences-config.md'));
});
