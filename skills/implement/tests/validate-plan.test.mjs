import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createPlanTemplate, runPlanCli, validatePlanContent } from '../scripts/validate-plan.mjs';

const VALID_PLAN = `# Greet Utility Implementation Plan

> **For agentic workers:** REQUIRED SKILL: Use implement to execute this plan task-by-task. Respect the handed-off git_state: inherit prepared, otherwise prepare; use git-workflow for checkpoint/finalize. Steps use checkbox (\`- [ ]\`) syntax for tracking.

**Goal:** Add a greet(name) helper with trimmed fallback behavior.

**Scope Source:** docs/scope/2026-12-09-greet-util.md

**Architecture:** Pure helper exported from src/greet.mjs, verified by node:test unit tests.

**Tech Stack:** Node.js ESM, node:test

**Verification:** \`node --test test/greet.test.mjs\`

---

### Task 1: Implement greet helper

**Files:**
- Create: \`src/greet.mjs\`
- Test/Verify: \`test/greet.test.mjs\`

**Acceptance:** \`greet("Ada")\` returns \`"Hello, Ada!"\` and blank input returns \`"Hello, world!"\`.

- [ ] **Step 1: Write failing test**
- [ ] **Step 2: Run \`node --test test/greet.test.mjs\` and confirm RED**
- [ ] **Step 3: Implement minimal \`src/greet.mjs\` and verify GREEN**
- [ ] **Step 4: Git checkpoint via \`git-workflow\` in \`checkpoint\` mode**
`;

test('accepts a valid implementation plan with docs/plans path', () => {
  const res = validatePlanContent(VALID_PLAN, {
    filePath: 'docs/plans/2026-12-09-greet-util/plan-greet-util.md',
  });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('rejects invalid docs/plans path naming', () => {
  const res = validatePlanContent(VALID_PLAN, {
    filePath: 'docs/plans/greet/notes.md',
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('path:')));
});

test('rejects missing header metadata and worker banner', () => {
  const broken = `# Plan\n\n### Task 1: Do work\n**Files:**\n- Modify: \`a.js\`\n**Acceptance:** ok\n- [ ] Step 1 checkpoint\n`;
  const res = validatePlanContent(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('For agentic workers')));
  assert.ok(res.errors.some((e) => e.includes('**Goal:**')));
});

test('rejects tasks missing Files, Acceptance, checkboxes, or checkpoint', () => {
  const badTask = VALID_PLAN.replace('**Acceptance:** `greet("Ada")` returns `"Hello, Ada!"` and blank input returns `"Hello, world!"`.', '')
    .replace('- [ ] **Step 4: Git checkpoint via `git-workflow` in `checkpoint` mode**', '');
  const res = validatePlanContent(badTask);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('missing "**Acceptance:**')));
  assert.ok(res.errors.some((e) => e.includes('missing git checkpoint')));
});

test('rejects banned placeholders and vague directives', () => {
  const vague = VALID_PLAN
    .replace('Implement minimal `src/greet.mjs` and verify GREEN', 'TODO add appropriate error handling')
    .replace('Pure helper exported from src/greet.mjs, verified by node:test unit tests.', '[2-3 sentences about approach]');
  const res = validatePlanContent(vague);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('TODO')));
  assert.ok(res.errors.some((e) => e.includes('add appropriate error handling')));
  assert.ok(res.errors.some((e) => e.includes('unreplaced template bracket')));
});

const MUTATIONS = [
  ['inline placeholder', (s) => s.replace('Add a greet(name) helper with trimmed fallback behavior.', '`TBD`'), 'placeholder:'],
  ['inline template', (s) => s.replace('Add a greet(name) helper with trimmed fallback behavior.', '`[One sentence describing what this builds]`'), 'placeholder:'],
  ['empty files', (s) => s.replace('- Create: `src/greet.mjs`\n- Test/Verify: `test/greet.test.mjs`', ''), 'files:'],
  ['blank file values', (s) => s.replace('- Create: `src/greet.mjs`\n- Test/Verify: `test/greet.test.mjs`', '- Modify: `   `'), 'files:'],
  ['placeholder path', (s) => s.replace('src/greet.mjs', 'exact/path/to/file.ext'), 'placeholder:'],
  ['empty metadata', (s) => s.replace('**Goal:** Add a greet(name) helper with trimmed fallback behavior.', '**Goal:**\n'), 'header:'],
  ['duplicate metadata', (s) => s.replace('**Tech Stack:**', '**Goal:** Conflicting goal\n\n**Tech Stack:**'), 'header:'],
  ['blank acceptance', (s) => s.replace('**Acceptance:** `greet("Ada")` returns `"Hello, Ada!"` and blank input returns `"Hello, world!"`.', '**Acceptance:**\n'), 'task('],
  ['task metadata masquerading as header', (s) => s.replace('**Verification:** `node --test test/greet.test.mjs`\n', '') + '\n**Verification:** `node --test test/greet.test.mjs`', 'header:'],
  ['detached banner contracts', (s) => s.replace('> **For agentic workers:** REQUIRED SKILL: Use implement', '> **For agentic workers:** REQUIRED SKILL: Use another-skill'), 'header:'],
  ['lost git inheritance', (s) => s.replace('Respect the handed-off git_state: inherit prepared, otherwise prepare; ', ''), 'header:'],
  ['late title', (s) => 'Unrelated introduction\n\n' + s, 'header:'],
  ['empty task title', (s) => s.replace('Task 1: Implement greet helper', 'Task 1:'), 'tasks:'],
  ['duplicate task number', (s) => s + s.slice(s.indexOf('### Task 1:')), 'tasks:'],
  ['checkpoint mentioned only in prose', (s) => s.replace('- [ ] **Step 4: Git checkpoint via `git-workflow` in `checkpoint` mode**', 'Remember the git checkpoint.'), 'checkpoint:'],
  ['checkpoint before verification', (s) => s.replace('- [ ] **Step 1: Write failing test**', '- [ ] **Step 0: Git checkpoint**\n- [ ] **Step 1: Write failing test**'), 'checkpoint:'],
  ['unclosed fence hiding a task', (s) => s + '\n```markdown\n### Task 2: Hidden\nTODO', 'fence:'],
  ['short fence closer', (s) => s + '\n````js\n```\n', 'fence:'],
  ['wrong fence character', (s) => s + '\n~~~js\n```\n', 'fence:'],
];

for (const [name, mutate, prefix] of MUTATIONS) {
  test(`rejects mutation: ${name}`, () => {
    const result = validatePlanContent(mutate(VALID_PLAN));
    assert.equal(result.ok, false, `${name} was accepted`);
    assert.ok(result.errors.some((error) => error.startsWith(prefix)), result.errors.join('\n'));
  });
}

test('accepts checked steps, CRLF, Windows paths, and explicit filename override', () => {
  const result = validatePlanContent(VALID_PLAN.replaceAll('- [ ]', '- [x]').replaceAll('\n', '\r\n'), {
    filePath: 'C:\\repo\\docs\\plans\\2026-12-09-greet-util\\plan-greet-util.md',
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.equal(validatePlanContent(VALID_PLAN, { filePath: 'docs/plans/custom.md', checkFilename: false }).ok, true);
  assert.equal(validatePlanContent(VALID_PLAN, { filePath: 'custom.md', checkFilename: true }).ok, false);
});

test('accepts literal placeholders in code and names in concrete paths', () => {
  const result = validatePlanContent(VALID_PLAN.replace('src/greet.mjs', 'src/TODO.mjs') + '\n```js\nconst value = "TODO";\n```\nObserve `<span>` output and the `Promise<Profile>` type.\n');
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('rejects each header template hint including the technology slash', () => {
  for (const hint of ['Feature Name', 'One sentence describing what this builds', 'Approved spec path or source note', '2-3 sentences about approach', 'Key technologies/libraries', 'Primary commands or checks']) {
    const result = validatePlanContent(VALID_PLAN.replace('Add a greet(name) helper with trimmed fallback behavior.', `[${hint}]`));
    assert.equal(result.ok, false, hint);
    assert.ok(result.errors.some((error) => error.startsWith('placeholder:')), hint);
  }
});

test('every existing vague directive stays rejected in plain and inline text', () => {
  for (const phrase of ['TBD', 'TODO', 'implement later', 'fill in details', 'add appropriate error handling', 'add validation', 'handle edge cases', 'write tests for the above', 'similar to Task 2', '待定', '待补充', '待确认']) {
    for (const line of [phrase, `\`${phrase}\``]) {
      const result = validatePlanContent(VALID_PLAN + `\n${line}\n`);
      assert.equal(result.ok, false, line);
      assert.ok(result.errors.some((error) => error.startsWith('placeholder:')), line);
    }
  }
});

test('alternative verification plans need neither a failing test nor RED/GREEN markers', () => {
  const documentation = VALID_PLAN
    .replace('Write failing test', 'Record document baseline')
    .replace('Run `node --test test/greet.test.mjs` and confirm RED', 'Run `node scripts/check-links.mjs` and expect zero broken links')
    .replace('Implement minimal `src/greet.mjs` and verify GREEN', 'Update the documentation and rerun `node scripts/check-links.mjs`');
  assert.equal(validatePlanContent(documentation).ok, true);
});

test('accepts nested fence samples without treating their headings as plan structure', () => {
  const result = validatePlanContent(VALID_PLAN + '\n   ````markdown\n```js\n# Sample\n```\n   ````\n');
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('generated header preserves the handoff contract and unfinished template is rejected', () => {
  const template = createPlanTemplate();
  assert.match(template, /inherit prepared, otherwise prepare/u);
  assert.match(template, /checkpoint\/finalize/u);
  assert.match(template, /checkbox/u);
  const result = validatePlanContent(template);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.startsWith('placeholder:')));
  assert.equal(validatePlanContent(VALID_PLAN).ok, true);
});

test('CLI reads real files, preserves exit codes and filename flags, and emits a template', async (t) => {
  const directory = await mkdtemp(path.join(path.dirname(fileURLToPath(import.meta.url)), '.plan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'plan.md');
  const messages = [];
  const io = { write: (text) => messages.push(text), error: (text) => messages.push(text) };
  await writeFile(file, VALID_PLAN);
  assert.equal(await runPlanCli([file], io), 0);
  assert.equal(JSON.parse(messages.at(-1)).ok, true);
  assert.equal(await runPlanCli([file, '--check-filename'], io), 1);
  assert.equal(await runPlanCli([file, '--no-check-filename'], io), 0);
  await writeFile(file, VALID_PLAN.replace('**Goal:** Add a greet(name) helper with trimmed fallback behavior.', '**Goal:** TBD'));
  assert.equal(await runPlanCli([file], io), 1);
  assert.equal(JSON.parse(messages.at(-1)).ok, false);
  assert.equal(await runPlanCli([path.join(directory, 'missing.md')], io), 1);
  for (const args of [[], ['--unknown'], [file, 'extra.md']]) assert.equal(await runPlanCli(args, io), 2);
  assert.equal(await runPlanCli(['--template'], io), 0);
  assert.equal(messages.at(-1), createPlanTemplate());
});
