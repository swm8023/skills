import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('write-doc references its core guides, Mermaid index, and doc checker script', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  for (const rel of [
    'references/write-technical.md',
    'references/write-zh.md',
    'references/optimize-zh.md',
    'references/review-doc.md',
    'references/mermaid-diagrams/index.md',
    'scripts/check-doc.mjs',
  ]) {
    assert.ok(skill.includes(rel), `SKILL.md must reference ${rel}`);
    await access(path.join(skillRoot, rel));
  }
  await access(path.join(skillRoot, 'references/mermaid-diagrams/LICENSE'));
  await access(path.join(skillRoot, 'references/mermaid-diagrams/references/UPSTREAM.md'));
});
