import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function mustExist(relativePath) {
  const filename = path.join(skillRoot, relativePath);
  await access(filename);
  return filename;
}

test('pubwiki-search contains its active instructions and complete upstream material', async () => {
  const required = [
    'SKILL.md',
    'agents/openai.yaml',
    'references/UPSTREAM.md',
    'references/upstream-vault-search/README.md',
    'references/upstream-vault-search/reference.md',
    'references/upstream-vault-search/scripts/dataview.py',
    'references/upstream-vault-search/scripts/index.py',
    'references/upstream-vault-search/scripts/search.py',
    'scripts/wiki-state.mjs',
    'scripts/index.mjs',
    'scripts/search.mjs',
    'scripts/dataview.mjs',
    'scripts/yaml.mjs',
  ];
  await Promise.all(required.map(mustExist));

  const referenceFiles = await readdir(path.join(skillRoot, 'references'), { recursive: true });
  assert.deepEqual(referenceFiles.filter((filename) => path.basename(filename).toLowerCase() === 'skill.md'), []);

  const active = await readFile(await mustExist('SKILL.md'), 'utf8');
  const state = await readFile(await mustExist('scripts/wiki-state.mjs'), 'utf8');
  const upstream = await readFile(await mustExist('references/UPSTREAM.md'), 'utf8');
  assert.match(active, /name:\s*pubwiki-search/u);
  assert.match(active, /Obsidian/u);
  assert.match(active, /index/u);
  assert.match(active, /wiki\.config\.yaml/u);
  assert.doesNotMatch(active, /knowledge\.yaml/u);
  assert.doesNotMatch(state, /wiki\.config\.yaml|parseWikiConfig/u);
  assert.doesNotMatch(state, /knowledge\.yaml/u);
  assert.match(active, /wheelmaker`? MCP `?wiki`? tool \(`action: "prepare"`\)/u);
  assert.doesNotMatch(active, /wheelmaker cmd/u);
  assert.doesNotMatch(state, /wheelmaker cmd/u);
  assert.match(upstream, /03a22a8b563d1657cd1840b9f65000347a15a3b4/u);
  assert.doesNotMatch(active, /(?:^|[\/`])(?:lookup-knowledge|publish-knowledge)(?:$|[\/`])/u);
  assert.doesNotMatch(active, /--(?:config|data)\b/u);
});
