import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePlanContent } from '../scripts/validate-plan.mjs';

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
