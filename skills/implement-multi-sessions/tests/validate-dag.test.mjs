import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createDagTemplate, pathsOverlap, renderMermaidDag, runDagCli, validateDagDocument } from '../scripts/validate-dag.mjs';

function makeValidDag(overrides = {}) {
  return {
    version: 1,
    slug: 'demo-feature',
    goal: 'Build multi-session task orchestration with DAG validation.',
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

test('accepts a valid DAG and computes frontier, topoOrder, and Mermaid graph', () => {
  const doc = makeValidDag();
  const res = validateDagDocument(doc, {
    filePath: 'docs/plans/2026-12-29-demo-feature/tasks.json',
  });
  assert.equal(res.ok, true, res.errors.join('\n'));
  assert.deepEqual(res.frontier, ['T02', 'T03']);
  assert.equal(res.topoOrder[0], 'T01');
  assert.equal(res.topoOrder.at(-1), 'T04');
  assert.match(res.mermaid, /^flowchart TD/u);
  assert.match(res.mermaid, /T01 --> T02/u);
  assert.match(res.mermaid, /T03\["T03: Build UI view \(HITL\)"\]/u);
  assert.equal(res.mermaid, renderMermaidDag(doc));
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

  // Overlapping concurrent siblings T02 and T03 must be rejected in shared-workspace mode.
  shared.tasks[2].ownedFiles = ['server/handler/router.go'];
  const failRes = validateDagDocument(shared);
  assert.equal(failRes.ok, false);
  assert.ok(failRes.errors.some((e) => e.startsWith('overlap:') && e.includes('T02') && e.includes('T03')));

  // In worktree mode the same overlap is allowed with a merge-conflict warning.
  const wt = makeValidDag({ isolation: 'worktree' });
  wt.tasks[2].ownedFiles = ['server/handler/router.go'];
  const wtRes = validateDagDocument(wt);
  assert.equal(wtRes.ok, true, wtRes.errors.join('\n'));
  assert.ok(wtRes.warnings.some((w) => w.startsWith('overlap:')));

  // Ancestor/descendant overlap (T02 -> T04 both touching server/handler/) is always allowed.
  assert.equal(pathsOverlap('server/handler', 'server/handler/router.go'), true);
  assert.equal(pathsOverlap('server/handler', 'server/handler2/router.go'), false);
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

test('CLI supports validate, --check-files, --frontier, --mermaid, and --template', async (t) => {
  const dir = await mkdtemp(path.join(path.dirname(fileURLToPath(import.meta.url)), '.dag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tasksPath = path.join(dir, 'tasks.json');
  const doc = makeValidDag();
  await writeFile(tasksPath, JSON.stringify(doc, null, 2));

  const out = [];
  const err = [];
  const io = { write: (s) => out.push(s), error: (s) => err.push(s) };

  // Without task markdown files on disk, --check-files fails.
  assert.equal(await runDagCli([tasksPath, '--check-files'], io), 1);
  assert.equal(JSON.parse(out.at(-1)).ok, false);

  // Create task files and re-verify.
  for (const task of doc.tasks) {
    await writeFile(path.join(dir, task.file), `# ${task.id}: ${task.title}\n`);
  }
  assert.equal(await runDagCli([tasksPath, '--check-files'], io), 0);
  assert.equal(JSON.parse(out.at(-1)).ok, true);

  assert.equal(await runDagCli([tasksPath, '--frontier'], io), 0);
  const frontierResp = JSON.parse(out.at(-1));
  assert.deepEqual(frontierResp.frontier, ['T02', 'T03']);
  assert.equal(frontierResp.counts.done, 1);

  assert.equal(await runDagCli([tasksPath, '--mermaid'], io), 0);
  assert.match(out.at(-1), /^flowchart TD/u);

  assert.equal(await runDagCli(['--template'], io), 0);
  assert.equal(out.at(-1), createDagTemplate());

  assert.equal(await runDagCli([], io), 2);
});
