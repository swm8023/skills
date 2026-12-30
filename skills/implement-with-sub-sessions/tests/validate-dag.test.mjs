import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  checkScopeExpansion,
  createDagTemplate,
  pathsOverlap,
  renderMermaidDag,
  runDagCli,
  validateDagDocument,
  validateTaskFileContent,
} from '../scripts/validate-dag.mjs';

function makeValidDag(overrides = {}) {
  return {
    version: 1,
    slug: 'demo-feature',
    goal: 'Build sub-session task orchestration with DAG validation.',
    source: 'docs/scope/2026-12-29-demo-feature.md',
    isolation: 'worktree',
    integrationBranch: 'feature/demo-feature',
    tasks: [
      {
        id: 'T01',
        title: 'Define shared contract',
        file: 'T01-contract.md',
        blockedBy: [],
        mode: 'afk',
        status: 'done',
        commit: 'a1b2c3d',
        ownedFiles: ['server/protocol/types.go'],
        acceptance: ['Shared contract types compile cleanly.'],
        verify: 'go test ./protocol/...',
      },
      {
        id: 'T02',
        title: 'Implement backend handler',
        file: 'T02-backend.md',
        blockedBy: ['T01'],
        mode: 'afk',
        status: 'pending',
        ownedFiles: ['server/handler/'],
        acceptance: ['Backend handler passes unit tests.'],
        verify: 'go test ./handler/...',
      },
      {
        id: 'T03',
        title: 'Build UI view',
        file: 'T03-ui.md',
        blockedBy: ['T01'],
        mode: 'hitl',
        status: 'pending',
        ownedFiles: ['app/web/src/view.tsx'],
        acceptance: ['UI view renders statuses accurately.'],
        verify: 'npx jest view.test.tsx',
      },
      {
        id: 'T04',
        title: 'Wire integration tests',
        file: 'T04-integration.md',
        blockedBy: ['T02', 'T03'],
        mode: 'afk',
        status: 'pending',
        ownedFiles: ['server/handler/', 'app/web/src/view.tsx'],
        acceptance: ['End-to-end integration passes.'],
        verify: 'npm test',
      },
    ],
    ...overrides,
  };
}

function makeValidTaskMarkdown(task) {
  return [
    `# ${task.id}: ${task.title}`,
    '',
    '## 目标',
    `完成 ${task.title} 的核心实现与单测。`,
    '',
    '## 上下文指针',
    '- Spec: `docs/scope/2026-12-29-demo-feature.md`',
    '',
    '## 验收',
    `- ${Array.isArray(task.acceptance) ? task.acceptance[0] : task.acceptance}`,
    '',
    '## 验证',
    `- \`${task.verify}\``,
    '',
  ].join('\n');
}

test('accepts a valid DAG and computes frontier, activeTargets, canFinalize, topoOrder, and Mermaid graph', () => {
  const doc = makeValidDag();
  const res = validateDagDocument(doc, {
    filePath: 'docs/plans/2026-12-29-demo-feature/tasks.json',
  });
  assert.equal(res.ok, true, res.errors.join('\n'));
  assert.deepEqual(res.frontier, ['T02', 'T03']);
  assert.deepEqual(res.activeTargets, []);
  assert.deepEqual(res.activeTasks, []);
  assert.deepEqual(res.unfinished, ['T02', 'T03', 'T04']);
  assert.equal(res.canFinalize, false);
  assert.equal(res.nextStep, 'dispatch_and_wait');
  assert.match(res.actionHint, /activeTargets/u);
  assert.match(res.actionHint, /checkpoint/u);
  assert.match(res.actionHint, /tasks\.json\/dag\.md/u);
  assert.match(res.actionHint, /required summary/u);
  assert.match(res.actionHint, /1-500/u);
  assert.match(res.actionHint, /durable role\/task boundary/u);
  assert.match(res.actionHint, /400 runes/u);
  assert.match(res.actionHint, /board_append\/board_update\/board_delete/u);
  assert.match(res.actionHint, /board_query_note\(\)/u);
  assert.match(res.actionHint, /read_batch/u);
  assert.match(res.actionHint, /beginMessageId/u);
  assert.doesNotMatch(res.actionHint, /update_summary|spawn\.boardNote|list_sessions\([^)]*refresh/iu);
  for (const removed of [
    ['list', 'children'].join('_'),
    ['board', 'query('].join('_'),
    ['needs', 'Read'].join(''),
  ]) {
    assert.ok(!res.actionHint.includes(removed), `actionHint must not include removed token ${removed}`);
  }
  assert.equal(res.topoOrder[0], 'T01');
  assert.equal(res.topoOrder.at(-1), 'T04');
  assert.match(res.mermaid, /^flowchart TD/u);
  assert.match(res.mermaid, /T01 --> T02/u);
  assert.match(res.mermaid, /T03\["T03: Build UI view \(HITL\)"\]/u);
  assert.equal(res.mermaid, renderMermaidDag(doc));
});

test('computes wait-ready activeTargets and terminal canFinalize state', () => {
  const runningDoc = makeValidDag();
  runningDoc.tasks[1] = {
    ...runningDoc.tasks[1],
    status: 'running',
    sessionId: 'sess-backend-2',
    lastMessageId: 3,
    branch: 'task/demo-feature-T02',
    worktree: '.worktree/task-demo-feature-T02',
  };
  const runningRes = validateDagDocument(runningDoc);
  assert.equal(runningRes.ok, true, runningRes.errors.join('\n'));
  assert.deepEqual(runningRes.activeTargets, [{ sessionId: 'sess-backend-2', messageId: 3 }]);
  assert.deepEqual(Object.keys(runningRes.activeTargets[0]), ['sessionId', 'messageId']);
  assert.deepEqual(runningRes.activeTasks, [{ id: 'T02', sessionId: 'sess-backend-2', messageId: 3 }]);
  assert.equal(runningRes.canFinalize, false);
  assert.equal(runningRes.nextStep, 'dispatch_and_wait');

  // When no frontier remains but active tasks are running -> wait_active.
  const waitOnlyDoc = makeValidDag();
  waitOnlyDoc.tasks[1] = {
    ...waitOnlyDoc.tasks[1],
    status: 'running',
    sessionId: 'sess-backend-2',
    lastMessageId: 3,
    branch: 'task/demo-feature-T02',
    worktree: '.worktree/task-demo-feature-T02',
  };
  waitOnlyDoc.tasks[2] = {
    ...waitOnlyDoc.tasks[2],
    status: 'running',
    sessionId: 'sess-ui-3',
    lastMessageId: 2,
    branch: 'task/demo-feature-T03',
    worktree: '.worktree/task-demo-feature-T03',
  };
  const waitOnlyRes = validateDagDocument(waitOnlyDoc);
  assert.equal(waitOnlyRes.ok, true, waitOnlyRes.errors.join('\n'));
  assert.deepEqual(waitOnlyRes.frontier, []);
  assert.equal(waitOnlyRes.nextStep, 'wait_active');
  assert.match(waitOnlyRes.actionHint, /checkpoint/iu);
  assert.match(waitOnlyRes.actionHint, /tasks\.json\/dag\.md/u);
  assert.match(waitOnlyRes.actionHint, /status='ready'/u);
  assert.match(waitOnlyRes.actionHint, /read_batch/u);
  assert.match(waitOnlyRes.actionHint, /beginMessageId/u);

  // When no frontier and no active targets remain but unfinished tasks exist -> blocked_or_failed.
  const stuckDoc = makeValidDag();
  stuckDoc.tasks[1].status = 'failed';
  stuckDoc.tasks[2].status = 'blocked';
  const stuckRes = validateDagDocument(stuckDoc);
  assert.equal(stuckRes.ok, true, stuckRes.errors.join('\n'));
  assert.equal(stuckRes.canFinalize, false);
  assert.equal(stuckRes.nextStep, 'blocked_or_failed');
  assert.doesNotMatch(stuckRes.actionHint, /update_summary/u);
  assert.match(stuckRes.actionHint, /board_append\/board_update\/board_delete/u);
  assert.match(stuckRes.actionHint, /blocked\/verification_failed/u);

  const doneDoc = makeValidDag();
  for (const task of doneDoc.tasks) {
    task.status = task.id === 'T03' ? 'skipped' : 'done';
    if (task.status === 'done') task.commit = 'deadbeef';
  }
  const doneRes = validateDagDocument(doneDoc);
  assert.equal(doneRes.ok, true, doneRes.errors.join('\n'));
  assert.deepEqual(doneRes.unfinished, []);
  assert.equal(doneRes.canFinalize, true);
  assert.equal(doneRes.nextStep, 'finalize');
  assert.match(doneRes.actionHint, /finalize/u);

  const allSkipped = makeValidDag();
  for (const task of allSkipped.tasks) task.status = 'skipped';
  const allSkippedRes = validateDagDocument(allSkipped);
  assert.equal(allSkippedRes.canFinalize, false);
  assert.equal(allSkippedRes.nextStep, 'blocked_or_failed');
});

test('rejects cycles, unknown blockers, self-dependency, and missing root tasks', () => {
  const cyclic = makeValidDag();
  cyclic.tasks[0].blockedBy = ['T04'];
  const res = validateDagDocument(cyclic);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('cycle detected')));
  assert.ok(res.errors.some((e) => e.includes('empty blockedBy')));

  const unknown = makeValidDag();
  unknown.tasks[1].blockedBy = ['T99'];
  const res2 = validateDagDocument(unknown);
  assert.equal(res2.ok, false);
  assert.ok(res2.errors.some((e) => e.includes('unknown blockedBy')));

  const selfDep = makeValidDag();
  selfDep.tasks[1].blockedBy = ['T02'];
  const res3 = validateDagDocument(selfDep);
  assert.equal(res3.ok, false);
  assert.ok(res3.errors.some((e) => e.includes('cannot block itself')));
});

test('enforces non-overlapping ownedFiles for concurrent tasks in shared-workspace mode', () => {
  const shared = makeValidDag({ isolation: 'shared-workspace' });
  assert.equal(validateDagDocument(shared).ok, true);

  shared.tasks[2].ownedFiles = ['server/handler/router.go'];
  const failRes = validateDagDocument(shared);
  assert.equal(failRes.ok, false);
  assert.ok(failRes.errors.some((e) => e.startsWith('overlap:') && e.includes('T02') && e.includes('T03')));

  const wt = makeValidDag({ isolation: 'worktree' });
  wt.tasks[2].ownedFiles = ['server/handler/router.go'];
  const wtRes = validateDagDocument(wt);
  assert.equal(wtRes.ok, true, wtRes.errors.join('\n'));
  assert.ok(wtRes.warnings.some((w) => w.startsWith('overlap:')));

  assert.equal(pathsOverlap('server/handler', 'server/handler/router.go'), true);
  assert.equal(pathsOverlap('server/handler', 'server/handler2/router.go'), false);
});

test('enforces running metadata, in-project worktree paths, shared-workspace worktree ban, and dispatch fields', () => {
  const missingSession = makeValidDag();
  missingSession.tasks[1].status = 'running';
  const r1 = validateDagDocument(missingSession);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('sessionId')));
  assert.ok(r1.errors.some((e) => e.includes('lastMessageId')));
  assert.ok(r1.errors.some((e) => e.includes('branch')));
  assert.ok(r1.errors.some((e) => e.includes('worktree')));

  const badMsgId = makeValidDag({ isolation: 'shared-workspace' });
  badMsgId.tasks[1] = { ...badMsgId.tasks[1], status: 'running', sessionId: 's1', lastMessageId: '1' };
  const r2 = validateDagDocument(badMsgId);
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('lastMessageId')));

  for (const badWorktree of ['../outside-wt', '/abs/wt', 'C:\\abs\\wt', '.worktree/<slug>']) {
    const escaping = makeValidDag();
    escaping.tasks[1] = {
      ...escaping.tasks[1],
      status: 'running',
      sessionId: 's1',
      lastMessageId: 1,
      branch: 'task/demo-T02',
      worktree: badWorktree,
    };
    const res = validateDagDocument(escaping);
    assert.equal(res.ok, false, `expected failure for worktree=${badWorktree}`);
    assert.ok(res.errors.some((e) => e.includes('worktree')), res.errors.join('\n'));
  }

  const sharedWithWt = makeValidDag({ isolation: 'shared-workspace' });
  sharedWithWt.tasks[1].worktree = '.worktree/task-demo-T02';
  const r3 = validateDagDocument(sharedWithWt);
  assert.equal(r3.ok, false);
  assert.ok(r3.errors.some((e) => e.includes('shared-workspace') && e.includes('worktree')));

  const badDispatch = makeValidDag();
  badDispatch.tasks[1].agentType = 'TBD';
  badDispatch.tasks[1].model = '   ';
  badDispatch.tasks[1].effort = 42;
  const r4 = validateDagDocument(badDispatch);
  assert.equal(r4.ok, false);
  assert.ok(r4.errors.some((e) => e.includes('agentType')));
  assert.ok(r4.errors.some((e) => e.includes('model')));
  assert.ok(r4.errors.some((e) => e.includes('effort')));
});

test('rejects missing ownedFiles in shared-workspace, placeholders, bad paths, and template output', () => {
  const missingOwned = makeValidDag({ isolation: 'shared-workspace' });
  missingOwned.tasks[1].ownedFiles = [];
  const res1 = validateDagDocument(missingOwned);
  assert.equal(res1.ok, false);
  assert.ok(res1.errors.some((e) => e.includes('requires non-empty ownedFiles')));

  const placeholder = makeValidDag({ goal: 'TODO finish this' });
  assert.equal(validateDagDocument(placeholder).ok, false);

  const escaping = makeValidDag();
  escaping.tasks[1].ownedFiles = ['../outside/secret.txt'];
  assert.equal(validateDagDocument(escaping).ok, false);

  const badPath = validateDagDocument(makeValidDag(), { filePath: 'docs/plans/bad/tasks.json' });
  assert.equal(badPath.ok, false);
  assert.ok(badPath.errors.some((e) => e.startsWith('path:')));

  const templateDoc = JSON.parse(createDagTemplate());
  assert.equal(validateDagDocument(templateDoc).ok, false);
});

test('validates task markdown content for H1, placeholders, acceptance, and verification while allowing TODO in paths', () => {
  const validMd = makeValidTaskMarkdown(makeValidDag().tasks[0]);
  assert.equal(validateTaskFileContent(validMd, 'T01-contract.md').ok, true);

  // Path token containing TODO basename must not trigger placeholder false positive.
  const todoPathMd = `${validMd}\n- 参考路径：\`docs/TODO/checklist.md\`\n`;
  assert.equal(validateTaskFileContent(todoPathMd, 'T01-contract.md').ok, true);

  assert.equal(validateTaskFileContent('   \n', 'T01-contract.md').ok, false);
  assert.equal(validateTaskFileContent('No heading\n## 验收\nok\n## 验证\nnpm test\n', 'T01-contract.md').ok, false);
  assert.equal(validateTaskFileContent('# T01\n## 验收\nTBD\n## 验证\nnpm test\n', 'T01-contract.md').ok, false);
  assert.equal(validateTaskFileContent('# T01\n## 目标\n完成开发\n', 'T01-contract.md').ok, false);
});

test('evaluates shared-workspace scope expansion across uncontested, running conflict, and planned conflict cases', () => {
  const shared = makeValidDag({ isolation: 'shared-workspace' });
  shared.tasks[1] = {
    ...shared.tasks[1],
    status: 'running',
    sessionId: 'sess-T02',
    lastMessageId: 1,
  };
  shared.tasks[2] = {
    ...shared.tasks[2],
    status: 'pending',
    ownedFiles: ['app/web/src/view.tsx'],
  };

  // Uncontested new file (also overlapping ancestor T01 or descendant T04 is not a concurrent conflict).
  const okExpand = checkScopeExpansion(shared, 'T02', ['server/util/helper.go', 'server/protocol/types.go']);
  assert.equal(okExpand.ok, true, okExpand.errors.join('\n'));
  assert.equal(okExpand.verdict, 'uncontested');
  assert.match(okExpand.nextAction, /ownedFiles/u);
  assert.match(okExpand.nextAction, /board_append\/board_update/u);
  assert.deepEqual(okExpand.runningConflicts, []);
  assert.deepEqual(okExpand.plannedConflicts, []);

  // Overlaps pending concurrent sibling T03 -> replan_planned_overlap.
  const plannedHit = checkScopeExpansion(shared, 'T02', ['app/web/src/view.tsx']);
  assert.equal(plannedHit.ok, false);
  assert.equal(plannedHit.verdict, 'replan_planned_overlap');
  assert.match(plannedHit.nextAction, /blockedBy/u);
  assert.equal(plannedHit.plannedConflicts.length, 1);
  assert.equal(plannedHit.plannedConflicts[0].taskId, 'T03');

  // Make T03 running -> T02 requesting T03's file must wait_running_owner.
  shared.tasks[2] = {
    ...shared.tasks[2],
    status: 'running',
    sessionId: 'sess-T03',
    lastMessageId: 1,
  };
  const runningHit = checkScopeExpansion(shared, 'T02', ['app/web/src/view.tsx']);
  assert.equal(runningHit.ok, false);
  assert.equal(runningHit.verdict, 'wait_running_owner');
  assert.match(runningHit.nextAction, /paused/u);
  assert.match(runningHit.nextAction, /without mutating ownedFiles or blockedBy/u);
  assert.match(runningHit.nextAction, /re-run --check-expand/u);
  assert.equal(runningHit.runningConflicts.length, 1);
  assert.equal(runningHit.runningConflicts[0].taskId, 'T03');

  // Directory overlap against running sibling.
  const dirHit = checkScopeExpansion(shared, 'T03', ['server/handler/router.go']);
  assert.equal(dirHit.ok, false);
  assert.equal(dirHit.verdict, 'wait_running_owner');
  assert.equal(dirHit.runningConflicts[0].taskId, 'T02');

  // Rejects escaping path and unknown task ID.
  assert.equal(checkScopeExpansion(shared, 'T02', ['../outside.go']).ok, false);
  assert.equal(checkScopeExpansion(shared, 'T99', ['server/new.go']).ok, false);
});

test('CLI supports validate, deep --check-files, --frontier, --mermaid, --check-expand, and --template', async (t) => {
  const dir = await mkdtemp(path.join(path.dirname(fileURLToPath(import.meta.url)), '.dag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tasksPath = path.join(dir, 'tasks.json');
  const doc = makeValidDag({ isolation: 'shared-workspace', source: 'brief.md' });
  doc.tasks[1] = { ...doc.tasks[1], status: 'running', sessionId: 'sess-2', lastMessageId: 2 };
  await writeFile(tasksPath, JSON.stringify(doc, null, 2));

  const out = [];
  const err = [];
  const io = { write: (s) => out.push(s), error: (s) => err.push(s) };

  // Missing task files and brief.md fail --check-files.
  assert.equal(await runDagCli([tasksPath, '--check-files'], io), 1);
  assert.equal(JSON.parse(out.at(-1)).ok, false);

  // Stub task files without acceptance/verification or with TODO must still fail --check-files.
  await writeFile(path.join(dir, 'brief.md'), '# Brief\nTODO fill details\n');
  for (const task of doc.tasks) {
    await writeFile(path.join(dir, task.file), `# ${task.id}: ${task.title}\n`);
  }
  assert.equal(await runDagCli([tasksPath, '--check-files'], io), 1);
  const badFilesResp = JSON.parse(out.at(-1));
  assert.equal(badFilesResp.ok, false);
  assert.ok(badFilesResp.errors.some((e) => e.includes('brief.md')));
  assert.ok(badFilesResp.errors.some((e) => e.includes('T01-contract.md')));

  // Populate concrete brief.md and task markdown files -> --check-files passes.
  await writeFile(path.join(dir, 'brief.md'), '# Brief\n已确认目标：实现多子会话编排。\n');
  for (const task of doc.tasks) {
    await writeFile(path.join(dir, task.file), makeValidTaskMarkdown(task));
  }
  assert.equal(await runDagCli([tasksPath, '--check-files'], io), 0);
  assert.equal(JSON.parse(out.at(-1)).ok, true);

  assert.equal(await runDagCli([tasksPath, '--frontier'], io), 0);
  const frontierResp = JSON.parse(out.at(-1));
  assert.deepEqual(frontierResp.frontier, ['T03']);
  assert.deepEqual(frontierResp.activeTargets, [{ sessionId: 'sess-2', messageId: 2 }]);
  assert.equal(frontierResp.canFinalize, false);
  assert.equal(frontierResp.nextStep, 'dispatch_and_wait');
  assert.ok(frontierResp.actionHint.length > 0);
  assert.equal(frontierResp.counts.done, 1);

  assert.equal(await runDagCli([tasksPath, '--check-expand', 'T02', 'server/util/a.go'], io), 0);
  const okExpandCli = JSON.parse(out.at(-1));
  assert.equal(okExpandCli.verdict, 'uncontested');
  assert.match(okExpandCli.nextAction, /ownedFiles/u);

  assert.equal(await runDagCli([tasksPath, '--check-expand', 'T02', 'app/web/src/view.tsx'], io), 1);
  const blockedExpandCli = JSON.parse(out.at(-1));
  assert.equal(blockedExpandCli.verdict, 'replan_planned_overlap');
  assert.match(blockedExpandCli.nextAction, /blockedBy/u);

  assert.equal(await runDagCli([tasksPath, '--mermaid'], io), 0);
  assert.match(out.at(-1), /^flowchart TD/u);

  assert.equal(await runDagCli(['--template'], io), 0);
  assert.equal(out.at(-1), createDagTemplate());

  assert.equal(await runDagCli([], io), 2);
});
