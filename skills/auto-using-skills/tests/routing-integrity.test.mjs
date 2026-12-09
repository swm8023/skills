import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = path.resolve(skillRoot, '..');

const ROUTED_SKILLS = [
  'handoff',
  'implement',
  'debug',
  'wiki',
  'pubwiki-search',
  'pubwiki-markdown',
  'scope',
  'git-workflow',
];

async function readIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

test('every skill referenced as a route target in auto-using-skills exists on disk', async () => {
  const active = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  for (const name of ROUTED_SKILLS) {
    assert.match(active, new RegExp(`\`${name}\``, 'u'), `SKILL.md must route to ${name}`);
    await access(path.join(skillsDir, name, 'SKILL.md'));
  }
});

test('manual-only skills in repo are never listed as automatic route targets', async () => {
  const active = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const entries = await readdir(skillsDir, { withFileTypes: true });
  const manualOnly = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(skillsDir, entry.name);
    const skillMd = await readIfExists(path.join(dir, 'SKILL.md'));
    const openaiYaml = await readIfExists(path.join(dir, 'agents/openai.yaml'));
    const isManual =
      (skillMd && /^disable-model-invocation:\s*true\b/mu.test(skillMd)) ||
      (openaiYaml && /allow_implicit_invocation:\s*false\b/u.test(openaiYaml));
    if (isManual) manualOnly.push(entry.name);
  }

  assert.ok(manualOnly.length > 0, 'expected manual-only skills in repository');
  for (const name of manualOnly) {
    const autoRouteCall = new RegExp(`(?:调用|用)\\s*\`${name}\``, 'u');
    assert.doesNotMatch(
      active,
      autoRouteCall,
      `auto-using-skills must not auto-route to manual-only skill "${name}"`,
    );
  }
});

test('auto-using-skills preserves subagent stop and manual-only invocation guardrails', async () => {
  const active = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(active, /<SUBAGENT-STOP>/u);
  assert.match(active, /disable-model-invocation:\s*true/u);
  assert.match(active, /allow_implicit_invocation:\s*false/u);
});
