import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  checkScopeExpansion,
  validateDagDocument,
  validateTaskFileContent,
} from '../scripts/validate-dag.mjs';

const source = await readFile(new URL('../scripts/validate-dag.mjs', import.meta.url), 'utf8');

function baseDoc(overrides = {}) {
  return {
    version: 1,
    slug: 'demo',
    goal: 'Coordinate parallel sub-session tasks.',
    source: 'docs/scope/2026-12-29-demo.md',
    isolation: 'worktree',
    integrationBranch: 'feature/demo',
    tasks: [
      {
        id: 'T01',
        title: 'Base contract',
        file: 'T01-base.md',
        blockedBy: [],
        mode: 'afk',
        status: 'done',
        commit: 'abc1234',
        ownedFiles: ['src/types.ts'],
        acceptance: ['Types compile.'],
        verify: 'npm run typecheck',
      },
      {
        id: 'T02',
        title: 'Worker A',
        file: 'T02-a.md',
        blockedBy: ['T01'],
        mode: 'afk',
        status: 'running',
        sessionId: 'sess-a',
        lastMessageId: 1,
        branch: 'task/demo-T02',
        worktree: '.worktree/task-demo-T02',
        ownedFiles: ['src/a/'],
        acceptance: ['Module A passes tests.'],
        verify: 'npm test -- a',
      },
      {
        id: 'T03',
        title: 'Worker B',
        file: 'T03-b.md',
        blockedBy: ['T01'],
        mode: 'afk',
        status: 'pending',
        ownedFiles: ['src/b/'],
        acceptance: ['Module B passes tests.'],
        verify: 'npm test -- b',
      },
    ],
    ...overrides,
  };
}

const validTaskMd = [
  '# T01: Base contract',
  '',
  '## 验收',
  '- Types compile.',
  '',
  '## 验证',
  '- `npm run typecheck`',
].join('\n');

const mutations = [
  {
    name: 'cycle detection',
    from: 'if (topoOrder.length !== byId.size) {',
    to: 'if (false) {',
    check: (mod) => {
      const bad = baseDoc();
      bad.tasks[1].blockedBy = ['T01', 'T03'];
      bad.tasks[2].blockedBy = ['T02'];
      return { good: mod.validateDagDocument(baseDoc()).ok, bad: mod.validateDagDocument(bad).ok };
    },
  },
  {
    name: 'shared-workspace concurrent ownedFiles overlap rejection',
    from: "if (doc.isolation === 'shared-workspace') {\n            errors.push",
    to: "if (false) {\n            errors.push",
    check: (mod) => {
      const good = baseDoc({ isolation: 'shared-workspace' });
      delete good.tasks[1].branch;
      delete good.tasks[1].worktree;
      const bad = structuredClone(good);
      bad.tasks[2].ownedFiles = ['src/a/index.ts'];
      return { good: mod.validateDagDocument(good).ok, bad: mod.validateDagDocument(bad).ok };
    },
  },
  {
    name: 'running task sessionId and lastMessageId enforcement',
    from: "if (task.status === 'running') {",
    to: 'if (false) {',
    check: (mod) => {
      const bad = baseDoc();
      delete bad.tasks[1].sessionId;
      delete bad.tasks[1].lastMessageId;
      return { good: mod.validateDagDocument(baseDoc()).ok, bad: mod.validateDagDocument(bad).ok };
    },
  },
  {
    name: 'shared-workspace worktree prohibition',
    from: "if (doc.isolation === 'shared-workspace' && task.worktree !== undefined) {",
    to: 'if (false) {',
    check: (mod) => {
      const good = baseDoc({ isolation: 'shared-workspace' });
      delete good.tasks[1].branch;
      delete good.tasks[1].worktree;
      const bad = structuredClone(good);
      bad.tasks[1].worktree = '.worktree/task-demo-T02';
      return { good: mod.validateDagDocument(good).ok, bad: mod.validateDagDocument(bad).ok };
    },
  },
  {
    name: 'in-project worktree path safety check',
    from: 'if (!normalizeRelPath(task.worktree) || hasPlaceholder(task.worktree)) {',
    to: 'if (false) {',
    check: (mod) => {
      const bad = baseDoc();
      bad.tasks[1].worktree = '../outside-worktree';
      return { good: mod.validateDagDocument(baseDoc()).ok, bad: mod.validateDagDocument(bad).ok };
    },
  },
  {
    name: 'task markdown placeholder rejection',
    from: 'if (hasPlaceholder(clean)) {',
    to: 'if (false) {',
    check: (mod) => {
      const bad = validTaskMd.replace('Types compile.', 'TBD');
      return {
        good: mod.validateTaskFileContent(validTaskMd, 'T01-base.md').ok,
        bad: mod.validateTaskFileContent(bad, 'T01-base.md').ok,
      };
    },
  },
  {
    name: 'scope expansion running sibling conflict detection',
    from: "if (other.status === 'running') {\n          runningConflicts.push",
    to: "if (false) {\n          runningConflicts.push",
    check: (mod) => {
      const goodDoc = baseDoc({ isolation: 'shared-workspace' });
      delete goodDoc.tasks[1].branch;
      delete goodDoc.tasks[1].worktree;
      goodDoc.tasks[2] = {
        ...goodDoc.tasks[2],
        status: 'running',
        sessionId: 'sess-b',
        lastMessageId: 1,
      };
      const goodRes = mod.checkScopeExpansion(goodDoc, 'T02', ['src/c/new.ts']);
      const badRes = mod.checkScopeExpansion(goodDoc, 'T02', ['src/b/file.ts']);
      return {
        good: goodRes.ok && goodRes.verdict === 'uncontested',
        bad: badRes.verdict !== 'wait_running_owner',
      };
    },
  },
  {
    name: 'stuck DAG blocked_or_failed classification',
    from: "if (canFinalize) return { nextStep: 'finalize',",
    to: "if (ok && frontier.length === 0 && activeTargets.length === 0) return { nextStep: 'finalize',",
    check: (mod) => {
      const done = baseDoc();
      for (const task of done.tasks) {
        task.status = 'done';
        task.commit = 'abc1234';
        delete task.sessionId;
        delete task.lastMessageId;
        delete task.branch;
        delete task.worktree;
      }
      const stuck = structuredClone(done);
      stuck.tasks[2].status = 'failed';
      delete stuck.tasks[2].commit;
      return {
        good: mod.validateDagDocument(done).nextStep === 'finalize',
        bad: mod.validateDagDocument(stuck).nextStep === 'finalize',
      };
    },
  },
];

for (const mutation of mutations) {
  test(`negative probe catches removal of ${mutation.name}`, async () => {
    const baseline = mutation.check({ validateDagDocument, validateTaskFileContent, checkScopeExpansion });
    assert.equal(baseline.good, true, `${mutation.name}: positive fixture must pass`);
    assert.equal(baseline.bad, false, `${mutation.name}: negative fixture must fail`);
    assert.ok(source.includes(mutation.from), `${mutation.name}: mutation anchor not found in validate-dag.mjs`);
    const changed = source.replace(mutation.from, mutation.to);
    assert.notEqual(changed, source);
    const mutated = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
    const probe = mutation.check(mutated);
    assert.equal(probe.good, true, `${mutation.name}: positive fixture must remain green`);
    assert.equal(probe.bad, true, `${mutation.name}: removing the control must admit the violation`);
  });
}
