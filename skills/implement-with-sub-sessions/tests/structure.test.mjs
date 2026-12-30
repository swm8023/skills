import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = path.resolve(skillRoot, '..');

function frontmatter(md) {
  return (/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(md)?.[1] ?? '').replace(/\r\n/gu, '\n');
}

function descriptionOf(md) {
  const raw = /^description:[ \t]*(.+)$/mu.exec(frontmatter(md))?.[1]?.trim() ?? '';
  return raw.replace(/^"(.*)"$/u, '$1').replace(/^'(.*)'$/u, '$1');
}

test('implement-with-sub-sessions enforces pure manual-only cross-harness metadata and core contracts', async () => {
  const [skill, yaml, validatorSrc] = await Promise.all([
    readFile(path.join(skillRoot, 'SKILL.md'), 'utf8'),
    readFile(path.join(skillRoot, 'agents/openai.yaml'), 'utf8'),
    readFile(path.join(skillRoot, 'scripts/validate-dag.mjs'), 'utf8'),
  ]);
  const fm = frontmatter(skill);
  const desc = descriptionOf(skill);

  assert.match(fm, /^name:[ \t]*implement-with-sub-sessions$/mu);
  assert.match(fm, /^disable-model-invocation:[ \t]*true$/mu);
  assert.doesNotMatch(desc, /[^\x20-\x7E]/u, 'frontmatter description must be pure English ASCII');
  assert.match(desc, /Use only when the user explicitly invokes implement-with-sub-sessions by name\./u);
  for (const boundary of ['scope', 'debug', 'implement']) {
    assert.match(desc, new RegExp(`\\b${boundary}\\b`, 'u'), `description must state negative boundary for ${boundary}`);
  }

  assert.match(yaml, /display_name:[ \t]*"Implement with Sub-Sessions"/u);
  assert.match(yaml, /\$implement-with-sub-sessions/u);
  assert.match(yaml, /^[ \t]*allow_implicit_invocation:[ \t]*false[ \t]*$/mu);

  assert.ok(Buffer.byteLength(skill, 'utf8') <= 3200, `SKILL.md must stay <= 3200 bytes under /no-prose Step 4 (got ${Buffer.byteLength(skill, 'utf8')})`);
  assert.doesNotMatch(skill, /子会话.*禁.*黑板|禁.*子会话.*board_append|只读黑板/u, 'SKILL.md must not restrict sub-sessions from writing blackboard notes');

  for (const token of [
    'scripts/validate-dag.mjs',
    '--check-expand',
    'approved-task',
    'worktree',
    'shared-workspace',
    'sub-session',
    'wheelmaker.session',
    'list_sessions',
    'summary',
    'board_append',
    'board_update',
    'board_delete',
    'board_query_note',
    'read_batch',
    'git-preferences.md',
  ]) {
    assert.ok(skill.includes(token), `SKILL.md must retain contract token ${token}`);
  }
  const routineSummaryRe = /(?:交付|阶段|结论|阻塞|进展|返工)[^。\n]*update_summary|call\s+update_summary\b/iu;
  const legacySessionPatterns = [
    { re: routineSummaryRe, label: 'routine/delivery/stage update_summary call' },
    { re: /spawn[^。\n]*boardNote|spawn\.boardNote\b/iu, label: 'removed spawn.boardNote parameter' },
    { re: /list_sessions\([^)]*\brefresh\b/iu, label: 'renamed list_sessions(refresh) parameter' },
  ];
  for (const { re, label } of legacySessionPatterns) {
    assert.doesNotMatch(skill, re, `SKILL.md must not contain ${label}`);
    assert.doesNotMatch(validatorSrc, re, `validate-dag.mjs must not contain ${label}`);
  }
  const removedSessionTokens = [
    ['list', 'children'].join('_'),
    ['list', 'tree'].join('_'),
    ['board', 'query('].join('_'),
    ['needs', 'Read'].join(''),
  ];
  for (const removed of removedSessionTokens) {
    assert.ok(!skill.includes(removed), `SKILL.md must not keep removed Session MCP token ${removed}`);
    assert.ok(!validatorSrc.includes(removed), `validate-dag.mjs must not keep removed Session MCP token ${removed}`);
  }

  await access(path.join(skillRoot, 'scripts/validate-dag.mjs'));
  await access(path.join(skillRoot, 'agents/openai.yaml'));
});

test('terminal stage preserves verification, wiki sync, and git-workflow finalize boundary', async () => {
  const text = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const section = text.slice(text.indexOf('## 收尾'));
  for (const token of ['finalize', 'blocked', 'complete', 'verification_failed', 'wiki']) {
    assert.match(section, new RegExp(`\\b${token}\\b`, 'u'), `missing terminal token ${token}`);
  }
});

test('sibling skills align with implement-with-sub-sessions and contain no old-name residuals', async () => {
  const siblingPaths = [
    'implement/SKILL.md',
    'git-workflow/SKILL.md',
    'read-first-before-coding/SKILL.md',
    'scope/SKILL.md',
    'wiki/SKILL.md',
  ];
  const contents = Object.fromEntries(await Promise.all(
    siblingPaths.map(async (rel) => [rel, await readFile(path.join(skillsDir, rel), 'utf8')]),
  ));

  const legacyName = ['implement', 'multi', 'sessions'].join('-');
  const removedSessionTokens = [
    ['list', 'children'].join('_'),
    ['list', 'tree'].join('_'),
    ['board', 'query('].join('_'),
    ['needs', 'Read'].join(''),
  ];
  for (const [rel, text] of Object.entries(contents)) {
    assert.ok(!text.includes(legacyName), `${rel} still references legacy skill name`);
    for (const removed of removedSessionTokens) {
      assert.ok(!text.includes(removed), `${rel} still references removed Session MCP token ${removed}`);
    }
  }
  for (const rel of ['implement/SKILL.md', 'git-workflow/SKILL.md', 'scope/SKILL.md', 'wiki/SKILL.md']) {
    assert.match(contents[rel], /implement-with-sub-sessions/u, `${rel} must reference implement-with-sub-sessions`);
  }
  assert.match(contents['implement/SKILL.md'], /board_query_note\(\)/u, 'implement/SKILL.md must use board_query_note()');
  assert.doesNotMatch(contents['implement/SKILL.md'], /\bupdate_summary\b/u, 'implement/SKILL.md must not instruct workers to call update_summary');
  for (const [rel, text] of Object.entries(contents)) {
    assert.doesNotMatch(text, /(?:交付|阶段|结论|阻塞|进展|返工)[^。\n]*update_summary|call\s+update_summary\b/iu, `${rel} must not instruct routine/delivery update_summary`);
    assert.doesNotMatch(text, /spawn[^。\n]*boardNote|spawn\.boardNote\b/iu, `${rel} must not reference removed spawn.boardNote`);
    assert.doesNotMatch(text, /list_sessions\([^)]*\brefresh\b/iu, `${rel} must not reference renamed list_sessions(refresh)`);
  }
  // Pure manual-only skill must NOT be routed from read-first-before-coding, and child approved-task must skip it.
  assert.doesNotMatch(contents['read-first-before-coding/SKILL.md'], /implement-with-sub-sessions/u);
  assert.match(contents['read-first-before-coding/SKILL.md'], /<SUBAGENT-STOP>[\s\S]*approved-task[\s\S]*<\/SUBAGENT-STOP>/u);
});
