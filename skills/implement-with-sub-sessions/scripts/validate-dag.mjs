#!/usr/bin/env node
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TASKS_PATH_RE = /(?:^|\/)docs\/plans\/\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\/tasks\.json$/u;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const TASK_ID_RE = /^T\d{2,}[a-z]?$/u;
const VALID_ISOLATIONS = new Set(['worktree', 'shared-workspace']);
const VALID_MODES = new Set(['afk', 'hitl']);
const VALID_STATUSES = new Set(['pending', 'running', 'blocked', 'done', 'failed', 'skipped']);

const BANNED_PHRASES = [
  /\bTBD\b/iu, /\bTODO\b/iu, /\bimplement later\b/iu, /\bfill in details\b/iu,
  /\badd appropriate error handling\b/iu, /\badd validation\b/iu, /\bhandle edge cases\b/iu,
  /\bwrite tests for the above\b/iu, /待定|待补充|待确认/u,
];
const TEMPLATE_TOKEN_RE = /<(?:YYYY-MM-DD|slug|id|path|command|branch)>|\[(?:One sentence[^\]]*|Task title|Observable result|Exact command)\]/u;
const ACCEPTANCE_RE = /验收|acceptance/iu;
const VERIFY_RE = /验证|verify|verification/iu;

function hasPlaceholder(text) {
  if (typeof text !== 'string') return false;
  if (TEMPLATE_TOKEN_RE.test(text)) return true;
  return BANNED_PHRASES.some((re) => re.test(text));
}

// Paths may legitimately contain a TODO basename; standalone TODO is unfinished prose.
function placeholderText(text) {
  return text.replace(/(?:[\w.-]+[/\\])+[\w.-]+/gu, (token) => (TEMPLATE_TOKEN_RE.test(token) ? token : ''));
}

function normalizeRelPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00\r\n]/u.test(trimmed)) return null;
  const slash = trimmed.replace(/\\/gu, '/');
  if (slash.startsWith('/') || /^[a-zA-Z]:/u.test(slash)) return null;
  const parts = slash.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.some((part) => part === '..')) return null;
  return parts.join('/');
}

function isConcreteToken(value, { allowSpaces = false } = {}) {
  if (typeof value !== 'string') return false;
  if (value.trim() !== value || !value || hasPlaceholder(value)) return false;
  if (!allowSpaces && /\s/u.test(value)) return false;
  return true;
}

function isPositiveInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function structuralLines(markdown, errors, label) {
  let fence = null;
  const result = [];
  const source = markdown.replace(/\r\n/gu, '\n').split('\n');
  for (let i = 0; i < source.length; i += 1) {
    const text = source[i];
    const marker = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = { char: marker[1][0], length: marker[1].length, line: i + 1 };
      continue;
    }
    result.push({ lineNo: i + 1, text });
  }
  if (fence) errors.push(`file(${label}): line ${fence.line} has an unclosed code fence`);
  return result;
}

export function validateTaskFileContent(markdown, label = 'task.md') {
  const errors = [];
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return { ok: false, errors: [`file(${label}): task file must be non-empty Markdown with H1, acceptance, and verification`] };
  }
  const lines = structuralLines(markdown, errors, label);
  const nonEmpty = lines.filter(({ text }) => text.trim());
  if (nonEmpty.length === 0 || !/^#\s+\S/u.test(nonEmpty[0].text)) {
    errors.push(`file(${label}): start the task file with an H1 heading (# T<NN>: <title>)`);
  }

  let hasAcceptance = false;
  let hasVerify = false;
  for (let i = 0; i < lines.length; i += 1) {
    const { lineNo, text } = lines[i];
    const clean = placeholderText(text);
    if (hasPlaceholder(clean)) {
      errors.push(`file(${label}): line ${lineNo} contains a placeholder or banned phrase; supply concrete task details`);
    }
    const nextNonEmpty = lines.slice(i + 1).find((entry) => entry.text.trim())?.text ?? '';
    const hasInlineContent = /[:：]\s*\S/u.test(text);
    const hasSectionBody = /^#{2,6}\s+/u.test(text) && Boolean(nextNonEmpty) && !/^#{1,6}\s+/u.test(nextNonEmpty);
    if (ACCEPTANCE_RE.test(text) && (hasInlineContent || hasSectionBody)) hasAcceptance = true;
    if (VERIFY_RE.test(text) && (hasInlineContent || hasSectionBody)) hasVerify = true;
  }
  if (!hasAcceptance) {
    errors.push(`file(${label}): missing concrete acceptance section (## 验收 / **Acceptance:**)`);
  }
  if (!hasVerify) {
    errors.push(`file(${label}): missing concrete verification section (## 验证 / **Verify:**)`);
  }
  return { ok: errors.length === 0, errors };
}

export function pathsOverlap(a, b) {
  const na = normalizeRelPath(a);
  const nb = normalizeRelPath(b);
  if (!na || !nb) return false;
  return na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
}

function sanitizeMermaidLabel(text) {
  return String(text ?? '').replace(/["\r\n]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

export function renderMermaidDag(doc) {
  const lines = ['flowchart TD'];
  const statusTag = {
    pending: '',
    running: ' [running]',
    blocked: ' [blocked]',
    done: ' [done]',
    failed: ' [failed]',
    skipped: ' [skipped]',
  };
  for (const task of doc.tasks ?? []) {
    const modeSuffix = task.mode === 'hitl' ? ' (HITL)' : '';
    const label = sanitizeMermaidLabel(`${task.id}: ${task.title}${modeSuffix}${statusTag[task.status] ?? ''}`);
    lines.push(`  ${task.id}["${label}"]`);
  }
  for (const task of doc.tasks ?? []) {
    for (const dep of task.blockedBy ?? []) {
      lines.push(`  ${dep} --> ${task.id}`);
    }
  }
  return lines.join('\n');
}

function buildAncestorMap(byId, topoOrder) {
  const ancestors = new Map();
  for (const id of topoOrder) {
    const set = new Set();
    for (const dep of byId.get(id).blockedBy ?? []) {
      if (!byId.has(dep)) continue;
      set.add(dep);
      for (const anc of ancestors.get(dep) ?? []) set.add(anc);
    }
    ancestors.set(id, set);
  }
  return ancestors;
}

function classifyNextStep({ ok, canFinalize, frontier, activeTargets }) {
  if (!ok) {
    return { nextStep: 'fix_errors', actionHint: 'Fix all reported errors in tasks.json or task files before dispatching or finalizing.' };
  }
  if (canFinalize) return { nextStep: 'finalize', actionHint: 'All required tasks done; confirm zero leftover worktrees, run full verification, reconcile wiki, then call git-workflow finalize.' };
  if (frontier.length > 0) {
    return { nextStep: 'dispatch_and_wait', actionHint: "Spawn ready frontier tasks with required summary (1-500 chars stating durable role/task boundary; omit agentType/model/effort unless switching; reuse existing sessionId via send when continuing closely related context; maintain live shared facts/constraints <=400 runes via board_append/board_update/board_delete and instruct workers to run board_query_note() first), record sessionId/lastMessageId in tasks.json, checkpoint updated tasks.json/dag.md cleanly before wait, then call wheelmaker.session wait(mode='any') with all activeTargets; if wait returns status='ready', inspect via read_batch (or read(beginMessageId, messageCount=1) for a single target) immediately without ending turn." };
  }
  if (activeTargets.length > 0) {
    return { nextStep: 'wait_active', actionHint: "Checkpoint updated tasks.json/dag.md cleanly before wait, then call wheelmaker.session wait(mode='any') with activeTargets; if wait returns status='ready', inspect via read_batch (or read(beginMessageId, messageCount=1) for a single target) immediately without ending turn, else yield." };
  }
  return { nextStep: 'blocked_or_failed', actionHint: 'No runnable frontier or active targets remain while unfinished tasks exist; inspect failed/blocked tasks, update or clean cross-branch alerts on the live board via board_append/board_update/board_delete if needed, replan or escalate, and call git-workflow finalize with blocked/verification_failed if stopping.' };
}

export function validateDagDocument(doc, options = {}) {
  const errors = [];
  const warnings = [];
  const emptyResult = () => ({
    ok: false,
    errors,
    warnings,
    frontier: [],
    activeTargets: [],
    activeTasks: [],
    unfinished: [],
    canFinalize: false,
    nextStep: 'fix_errors',
    actionHint: 'Fix all reported errors in tasks.json or task files before dispatching or finalizing.',
    topoOrder: [],
    counts: { pending: 0, running: 0, blocked: 0, done: 0, failed: 0, skipped: 0 },
    mermaid: '',
  });

  if (options.filePath && options.checkFilename !== false) {
    const normalized = options.filePath.replace(/\\/gu, '/');
    if ((options.checkFilename === true || /(?:^|\/)docs\/plans\//u.test(normalized)) && !TASKS_PATH_RE.test(normalized)) {
      errors.push(`path: "${normalized}" must match docs/plans/YYYY-MM-DD-<slug>/tasks.json`);
    }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    errors.push('schema: tasks.json root must be a JSON object');
    return emptyResult();
  }
  if (doc.version !== 1) errors.push('schema: version must be 1');
  if (typeof doc.slug !== 'string' || !SLUG_RE.test(doc.slug.trim())) {
    errors.push('schema: slug must be a non-empty kebab-case string');
  }
  if (typeof doc.goal !== 'string' || !doc.goal.trim() || hasPlaceholder(doc.goal)) {
    errors.push('schema: goal must be a concrete non-empty string without placeholders');
  }
  if (typeof doc.source !== 'string' || !doc.source.trim() || hasPlaceholder(doc.source)) {
    errors.push('schema: source must point to an approved spec or brief file');
  }
  if (!VALID_ISOLATIONS.has(doc.isolation)) {
    errors.push('schema: isolation must be "worktree" or "shared-workspace"');
  }
  if (typeof doc.integrationBranch !== 'string' || !doc.integrationBranch.trim() || hasPlaceholder(doc.integrationBranch)) {
    errors.push('schema: integrationBranch must be a non-empty branch name');
  }
  if (!Array.isArray(doc.tasks) || doc.tasks.length === 0) {
    errors.push('tasks: tasks must be a non-empty array');
    return emptyResult();
  }

  const byId = new Map();
  const seenFiles = new Set();
  for (let i = 0; i < doc.tasks.length; i += 1) {
    const task = doc.tasks[i];
    const tag = `tasks[${i}]`;
    if (!task || typeof task !== 'object' || Array.isArray(task)) {
      errors.push(`task(${tag}): must be an object`);
      continue;
    }
    const id = typeof task.id === 'string' ? task.id.trim() : '';
    if (!TASK_ID_RE.test(id)) {
      errors.push(`task(${tag}): id "${id}" must match T01, T02, T02a...`);
      continue;
    }
    if (byId.has(id)) {
      errors.push(`task(${id}): duplicate task id`);
      continue;
    }
    byId.set(id, task);

    if (typeof task.title !== 'string' || !task.title.trim() || hasPlaceholder(task.title)) {
      errors.push(`task(${id}): title must be a concrete non-empty string without placeholders`);
    }
    const relFile = normalizeRelPath(task.file);
    if (!relFile || !relFile.endsWith('.md') || hasPlaceholder(task.file)) {
      errors.push(`task(${id}): file must be a relative .md path inside the plan directory`);
    } else if (seenFiles.has(relFile)) {
      errors.push(`task(${id}): duplicate task file "${relFile}"`);
    } else {
      seenFiles.add(relFile);
    }
    if (!VALID_MODES.has(task.mode)) {
      errors.push(`task(${id}): mode must be "afk" or "hitl"`);
    }
    if (!VALID_STATUSES.has(task.status)) {
      errors.push(`task(${id}): status must be one of pending|running|blocked|done|failed|skipped`);
    }
    const acceptanceList = Array.isArray(task.acceptance)
      ? task.acceptance
      : (typeof task.acceptance === 'string' ? [task.acceptance] : []);
    if (acceptanceList.length === 0 || acceptanceList.some((item) => typeof item !== 'string' || !item.trim() || hasPlaceholder(item))) {
      errors.push(`task(${id}): acceptance must be a concrete non-empty string or string array without placeholders`);
    }
    if (typeof task.verify !== 'string' || !task.verify.trim() || hasPlaceholder(task.verify)) {
      errors.push(`task(${id}): verify must be a concrete non-empty verification command or baseline check`);
    }
    if (!Array.isArray(task.blockedBy)) {
      errors.push(`task(${id}): blockedBy must be an array`);
    }
    if (task.ownedFiles !== undefined) {
      if (!Array.isArray(task.ownedFiles)) {
        errors.push(`task(${id}): ownedFiles must be an array of relative paths`);
      } else {
        for (const entry of task.ownedFiles) {
          if (!normalizeRelPath(entry) || hasPlaceholder(entry)) {
            errors.push(`task(${id}): invalid ownedFiles path "${String(entry)}"`);
          }
        }
      }
    }
    if (doc.isolation === 'shared-workspace' && (!Array.isArray(task.ownedFiles) || task.ownedFiles.length === 0)) {
      errors.push(`task(${id}): shared-workspace isolation requires non-empty ownedFiles`);
    }

    for (const field of ['agentType', 'model', 'effort']) {
      if (task[field] !== undefined && !isConcreteToken(task[field], { allowSpaces: true })) {
        errors.push(`task(${id}): ${field} must be a concrete non-empty trimmed string without placeholders`);
      }
    }
    for (const field of ['sessionId', 'branch', 'commit']) {
      if (task[field] !== undefined && !isConcreteToken(task[field])) {
        errors.push(`task(${id}): ${field} must be a non-empty string without whitespace or placeholders`);
      }
    }
    if (task.lastMessageId !== undefined && !isPositiveInt(task.lastMessageId)) {
      errors.push(`task(${id}): lastMessageId must be a positive integer`);
    }
    if (doc.isolation === 'shared-workspace' && task.worktree !== undefined) {
      errors.push(`task(${id}): shared-workspace isolation forbids worktree; omit worktree or switch isolation to "worktree"`);
    }
    if (task.worktree !== undefined) {
      if (!normalizeRelPath(task.worktree) || hasPlaceholder(task.worktree)) {
        errors.push(`task(${id}): worktree must be a relative path inside the project root (required by wheelmaker.session spawn cwd), e.g. .worktree/task-<slug>-${id}`);
      }
    }
    if (task.status === 'running') {
      if (!isConcreteToken(task.sessionId)) {
        errors.push(`task(${id}): running task requires sessionId`);
      }
      if (!isPositiveInt(task.lastMessageId)) {
        errors.push(`task(${id}): running task requires positive integer lastMessageId for wheelmaker.session wait`);
      }
      if (doc.isolation === 'worktree') {
        if (!isConcreteToken(task.branch)) {
          errors.push(`task(${id}): running worktree task requires branch`);
        }
        if (task.worktree === undefined) {
          errors.push(`task(${id}): running worktree task requires in-project relative worktree path`);
        }
      }
    }
  }

  // Validate edges and compute Kahn topological order.
  const inDegree = new Map();
  const dependents = new Map();
  let rootCount = 0;
  for (const id of byId.keys()) {
    inDegree.set(id, 0);
    dependents.set(id, []);
  }
  for (const [id, task] of byId.entries()) {
    if (!Array.isArray(task.blockedBy)) continue;
    if (task.blockedBy.length === 0) rootCount += 1;
    const seenDeps = new Set();
    for (const dep of task.blockedBy) {
      if (typeof dep !== 'string' || !byId.has(dep)) {
        errors.push(`dag(${id}): unknown blockedBy reference "${String(dep)}"`);
        continue;
      }
      if (dep === id) {
        errors.push(`dag(${id}): task cannot block itself`);
        continue;
      }
      if (seenDeps.has(dep)) {
        errors.push(`dag(${id}): duplicate blockedBy reference "${dep}"`);
        continue;
      }
      seenDeps.add(dep);
      dependents.get(dep).push(id);
      inDegree.set(id, inDegree.get(id) + 1);
    }
  }
  if (byId.size > 0 && rootCount === 0) {
    errors.push('dag: at least one task must have an empty blockedBy array');
  }

  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const topoOrder = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    topoOrder.push(cur);
    for (const next of dependents.get(cur) ?? []) {
      const nextDeg = inDegree.get(next) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (topoOrder.length !== byId.size) {
    const cycleNodes = [...byId.keys()].filter((id) => !topoOrder.includes(id));
    errors.push(`dag: cycle detected involving ${cycleNodes.join(', ')}`);
  }

  const ancestors = buildAncestorMap(byId, topoOrder);

  if (topoOrder.length === byId.size) {
    const ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += 1) {
      const aId = ids[i];
      const a = byId.get(aId);
      if (a.status === 'skipped' || !Array.isArray(a.ownedFiles) || a.ownedFiles.length === 0) continue;
      for (let j = i + 1; j < ids.length; j += 1) {
        const bId = ids[j];
        const b = byId.get(bId);
        if (b.status === 'skipped' || !Array.isArray(b.ownedFiles) || b.ownedFiles.length === 0) continue;
        if (ancestors.get(aId)?.has(bId) || ancestors.get(bId)?.has(aId)) continue;
        const hits = [];
        for (const fa of a.ownedFiles) {
          for (const fb of b.ownedFiles) {
            if (pathsOverlap(fa, fb)) {
              hits.push(fa === fb ? fa : `${fa} <-> ${fb}`);
            }
          }
        }
        if (hits.length > 0) {
          const msg = `overlap: concurrent tasks ${aId} and ${bId} overlap on ownedFiles (${hits.join(', ')})`;
          if (doc.isolation === 'shared-workspace') {
            errors.push(`${msg}; add a blockedBy edge or split ownedFiles`);
          } else {
            warnings.push(`${msg}; expect possible merge conflicts across worktrees`);
          }
        }
      }
    }
  }

  const frontier = [];
  const activeTargets = [];
  const activeTasks = [];
  const unfinished = [];
  const counts = { pending: 0, running: 0, blocked: 0, done: 0, failed: 0, skipped: 0 };
  for (const id of topoOrder) {
    const task = byId.get(id);
    if (counts[task.status] !== undefined) counts[task.status] += 1;
    if (task.status !== 'done' && task.status !== 'skipped') unfinished.push(id);
    if (task.status === 'running' && isConcreteToken(task.sessionId) && isPositiveInt(task.lastMessageId)) {
      activeTargets.push({ sessionId: task.sessionId, messageId: task.lastMessageId });
      activeTasks.push({ id, sessionId: task.sessionId, messageId: task.lastMessageId });
    }
    if (task.status !== 'pending') continue;
    const ready = (task.blockedBy ?? []).every((dep) => {
      const depStatus = byId.get(dep)?.status;
      return depStatus === 'done' || depStatus === 'skipped';
    });
    if (ready) frontier.push(id);
  }

  const ok = errors.length === 0;
  const canFinalize = ok && unfinished.length === 0 && counts.done > 0;
  const { nextStep, actionHint } = classifyNextStep({ ok, canFinalize, frontier, activeTargets });
  return {
    ok,
    errors,
    warnings,
    frontier,
    activeTargets,
    activeTasks,
    unfinished,
    canFinalize,
    nextStep,
    actionHint,
    topoOrder,
    counts,
    mermaid: topoOrder.length === byId.size ? renderMermaidDag(doc) : '',
  };
}

export function checkScopeExpansion(doc, taskId, requestedFiles) {
  const base = validateDagDocument(doc);
  if (!base.ok) {
    return {
      ok: false,
      verdict: 'invalid_dag',
      nextAction: 'Fix DAG validation errors before evaluating scope expansion.',
      errors: base.errors,
      runningConflicts: [],
      plannedConflicts: [],
      completedOverlaps: [],
    };
  }
  const byId = new Map(doc.tasks.map((task) => [task.id, task]));
  const target = byId.get(taskId);
  const errors = [];
  if (!target) {
    errors.push(`expand: unknown taskId "${String(taskId)}"`);
  }
  if (!Array.isArray(requestedFiles) || requestedFiles.length === 0) {
    errors.push('expand: requestedFiles must be a non-empty array of relative paths');
  } else {
    for (const file of requestedFiles) {
      if (!normalizeRelPath(file) || hasPlaceholder(file)) {
        errors.push(`expand: invalid requested path "${String(file)}"`);
      }
    }
  }
  if (errors.length > 0) {
    return {
      ok: false,
      verdict: 'invalid_request',
      nextAction: 'Supply an existing taskId and valid project-relative paths before re-running --check-expand.',
      errors,
      runningConflicts: [],
      plannedConflicts: [],
      completedOverlaps: [],
    };
  }

  const ancestors = buildAncestorMap(byId, base.topoOrder);
  const runningConflicts = [];
  const plannedConflicts = [];
  const completedOverlaps = [];

  for (const other of doc.tasks) {
    if (other.id === taskId || other.status === 'skipped') continue;
    if (ancestors.get(taskId)?.has(other.id) || ancestors.get(other.id)?.has(taskId)) continue;
    if (!Array.isArray(other.ownedFiles) || other.ownedFiles.length === 0) continue;
    for (const req of requestedFiles) {
      for (const owned of other.ownedFiles) {
        if (!pathsOverlap(req, owned)) continue;
        const conflict = { taskId: other.id, status: other.status, requested: req, owned };
        if (other.status === 'running') {
          runningConflicts.push(conflict);
        } else if (other.status === 'done') {
          completedOverlaps.push(conflict);
        } else {
          plannedConflicts.push(conflict);
        }
      }
    }
  }

  if (runningConflicts.length > 0) {
    return {
      ok: false,
      verdict: 'wait_running_owner',
      nextAction: 'Keep requester paused without mutating ownedFiles or blockedBy yet; after conflicting running owner finishes and Coordinator checkpoints its ownedFiles, re-run --check-expand before granting or adding blockedBy.',
      errors: [],
      runningConflicts,
      plannedConflicts,
      completedOverlaps,
    };
  }
  if (plannedConflicts.length > 0) {
    return {
      ok: false,
      verdict: 'replan_planned_overlap',
      nextAction: 'Do not grant yet; add a blockedBy edge, split ownedFiles, or extract a shared prerequisite task (cancel impacted siblings if foundational) before resuming.',
      errors: [],
      runningConflicts,
      plannedConflicts,
      completedOverlaps,
    };
  }
  return {
    ok: true,
    verdict: 'uncontested',
    nextAction: 'Add requestedFiles to task.ownedFiles, update tasks.json (board_append/board_update if shared contract/ownership affects siblings), and send approval to resume.',
    errors: [],
    runningConflicts,
    plannedConflicts,
    completedOverlaps,
  };
}

export function createDagTemplate() {
  return JSON.stringify({
    version: 1,
    slug: '<slug>',
    goal: '[One sentence describing what this builds]',
    source: 'docs/scope/<YYYY-MM-DD>-<slug>.md',
    isolation: 'worktree',
    integrationBranch: 'feature/<slug>',
    tasks: [
      {
        id: 'T01',
        title: '[Task title]',
        file: 'T01-<slug>.md',
        blockedBy: [],
        mode: 'afk',
        status: 'pending',
        ownedFiles: ['<path>'],
        acceptance: ['[Observable result]'],
        verify: '[Exact command]',
      },
    ],
  }, null, 2);
}

async function checkDiskFiles(inputPath, doc, result) {
  const dir = path.dirname(inputPath);
  if (typeof doc?.source === 'string') {
    const normalizedSource = normalizeRelPath(doc.source);
    if (normalizedSource === 'brief.md' || normalizedSource?.endsWith('/brief.md')) {
      const briefPath = path.join(dir, 'brief.md');
      try {
        const briefContent = await readFile(briefPath, 'utf8');
        if (!briefContent.trim() || hasPlaceholder(placeholderText(briefContent))) {
          result.errors.push('file(brief.md): brief.md must be non-empty without placeholders');
        }
      } catch {
        result.errors.push('file(brief.md): missing brief.md beside tasks.json');
      }
    } else if (normalizedSource && TASKS_PATH_RE.test(inputPath.replace(/\\/gu, '/'))) {
      const repoRoot = path.resolve(dir, '..', '..', '..');
      try {
        await access(path.join(repoRoot, normalizedSource));
      } catch {
        result.errors.push(`file(${normalizedSource}): source file referenced by tasks.json does not exist under repository root`);
      }
    }
  }
  if (Array.isArray(doc?.tasks)) {
    for (const task of doc.tasks) {
      const rel = normalizeRelPath(task?.file);
      if (!rel) continue;
      let content;
      try {
        content = await readFile(path.join(dir, rel), 'utf8');
      } catch {
        result.errors.push(`file(${rel}): missing task file "${rel}" beside tasks.json`);
        continue;
      }
      const checked = validateTaskFileContent(content, rel);
      result.errors.push(...checked.errors);
    }
  }
  result.ok = result.errors.length === 0;
  result.canFinalize = result.ok && result.unfinished.length === 0 && (result.counts?.done ?? 0) > 0;
  const next = classifyNextStep(result);
  result.nextStep = next.nextStep;
  result.actionHint = next.actionHint;
}

export async function runDagCli(args, io = {}) {
  const write = io.write ?? console.log;
  const error = io.error ?? console.error;
  if (args.length === 1 && args[0] === '--template') {
    write(createDagTemplate());
    return 0;
  }
  let inputPath = null;
  let checkFilename;
  let checkFiles = false;
  let outputMode = 'validate';
  let expandTaskId = null;
  const expandFiles = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--check-filename') checkFilename = true;
    else if (arg === '--no-check-filename') checkFilename = false;
    else if (arg === '--check-files') checkFiles = true;
    else if (arg === '--frontier') outputMode = 'frontier';
    else if (arg === '--mermaid') outputMode = 'mermaid';
    else if (arg === '--check-expand') {
      outputMode = 'expand';
      expandTaskId = args[i + 1] ?? null;
      i += 1;
      while (i + 1 < args.length && !args[i + 1].startsWith('-')) {
        expandFiles.push(args[i + 1]);
        i += 1;
      }
    } else if (!arg.startsWith('-') && !inputPath) inputPath = arg;
    else {
      error(`Unknown or extra argument: ${arg}`);
      return 2;
    }
  }
  if (!inputPath || (outputMode === 'expand' && (!expandTaskId || expandFiles.length === 0))) {
    error('Usage: node validate-dag.mjs <tasks.json> [--check-filename|--no-check-filename] [--check-files] [--frontier|--mermaid|--check-expand <taskId> <file...>] OR --template');
    return 2;
  }
  try {
    const raw = await readFile(inputPath, 'utf8');
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch (parseErr) {
      write(JSON.stringify({ path: inputPath, ok: false, errors: [`json: ${parseErr.message}`] }, null, 2));
      return 1;
    }
    if (outputMode === 'expand') {
      const expandRes = checkScopeExpansion(doc, expandTaskId, expandFiles);
      write(JSON.stringify({ path: inputPath, taskId: expandTaskId, requestedFiles: expandFiles, ...expandRes }, null, 2));
      return expandRes.ok ? 0 : 1;
    }
    const result = validateDagDocument(doc, { filePath: inputPath, checkFilename });
    if (checkFiles) {
      await checkDiskFiles(inputPath, doc, result);
    }
    if (outputMode === 'mermaid') {
      if (!result.ok) {
        error(result.errors.join('\n'));
        return 1;
      }
      write(result.mermaid);
      return 0;
    }
    if (outputMode === 'frontier') {
      write(JSON.stringify({
        path: inputPath,
        ok: result.ok,
        nextStep: result.nextStep,
        actionHint: result.actionHint,
        frontier: result.frontier,
        activeTargets: result.activeTargets,
        activeTasks: result.activeTasks,
        unfinished: result.unfinished,
        canFinalize: result.canFinalize,
        counts: result.counts,
        warnings: result.warnings,
        errors: result.errors,
      }, null, 2));
      return result.ok ? 0 : 1;
    }
    write(JSON.stringify({ path: inputPath, ...result }, null, 2));
    return result.ok ? 0 : 1;
  } catch (cause) {
    error(`Cannot read tasks file: ${cause.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runDagCli(process.argv.slice(2));
}
