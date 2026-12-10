import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('wiki skill references packaged wiki-tool script and write-doc delegation', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skill, /scripts\/wiki-tool\.mjs/u, 'SKILL.md must reference scripts/wiki-tool.mjs');
  assert.match(skill, /\.\.\/write-doc\/SKILL\.md/u, 'SKILL.md must delegate prose to ../write-doc/SKILL.md');
  await access(path.join(skillRoot, 'scripts/wiki-tool.mjs'));
  await access(path.resolve(skillRoot, '../write-doc/SKILL.md'));
});
