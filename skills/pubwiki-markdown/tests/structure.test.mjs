import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the skill can open its operational references and invoke its packaged commands', async () => {
  const active = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const references = [...active.matchAll(/\]\((references\/[^)]+)\)/gu)].map((match) => match[1]);
  const scripts = [...active.matchAll(/node <skill>\/(scripts\/[^\s`]+)/gu)].map((match) => match[1]);

  for (const filename of [
    'references/HTML-AND-ASSETS.md',
    'references/OBSIDIAN-WIKI-PATTERNS.md',
    'references/obsidian-markdown/obsidian-format.md',
  ]) {
    assert.ok(references.includes(filename), `SKILL.md must route to ${filename}`);
  }
  assert.deepEqual(scripts.sort(), ['scripts/normalize-note.mjs', 'scripts/resolve-repo.mjs']);
  await Promise.all([...references, ...scripts].map((filename) => access(path.join(skillRoot, filename))));
  await assert.rejects(access(path.join(skillRoot, 'assets/dochub/exporter.mjs')), { code: 'ENOENT' });
});

test('the packaged Obsidian references retain their attribution and license', async () => {
  const original = path.join(skillRoot, 'references/obsidian-markdown');
  const files = ['obsidian-format.md', 'CALLOUTS.md', 'EMBEDS.md', 'PROPERTIES.md', 'LICENSE'];
  await Promise.all(files.map((filename) => access(path.join(original, filename))));

  const upstream = await readFile(path.join(skillRoot, 'references/UPSTREAM.md'), 'utf8');
  assert.match(upstream, /a1dc48e68138490d522c04cbf5822214c6eb1202/u);
});
