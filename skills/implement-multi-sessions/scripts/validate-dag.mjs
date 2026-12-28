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

function hasPlaceholder(text) {
  if (typeof text !== 'string') return false;
  if (TEMPLATE_TOKEN_RE.test(text)) return true;
  return BANNED_PHRASES.some((re) => re.test(text));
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

export function validateDagDocument(doc, options = {}) {
  const errors = [];
  const warnings = [];
  if (options.filePath && options.checkFilename !== false) {
    const normalized = options.filePath.replace(/\\/gu, '/');
    if ((options.checkFilename === true || /(?:^|\/)docs\/plans\//u.test(normalized)) && !TASKS_PATH_RE.test(normalized)) {
      errors.push(`path: "${normalized}" must match docs/plans/YYYY-MM-DD-<slug>/tasks.json`);
    }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['schema: tasks.json root must be a JSON object'], warnings, frontier: [], topoOrder: [], mermaid: '' };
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
    return { ok: false, errors, warnings, frontier: [], topoOrder: [], mermaid: '' };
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

  // Ancestor reachability for concurrent write-set conflict checking.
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
  const counts = { pending: 0, running: 0, blocked: 0, done: 0, failed: 0, skipped: 0 };
  for (const id of topoOrder) {
    const task = byId.get(id);
    if (counts[task.status] !== undefined) counts[task.status] += 1;
    if (task.status !== 'pending') continue;
    const ready = (task.blockedBy ?? []).every((dep) => {
      const depStatus = byId.get(dep)?.status;
      return depStatus === 'done' || depStatus === 'skipped';
    });
    if (ready) frontier.push(id);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    frontier,
    topoOrder,
    counts,
    mermaid: topoOrder.length === byId.size ? renderMermaidDag(doc) : '',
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
  for (const arg of args) {
    if (arg === '--check-filename') checkFilename = true;
    else if (arg === '--no-check-filename') checkFilename = false;
    else if (arg === '--check-files') checkFiles = true;
    else if (arg === '--frontier') outputMode = 'frontier';
    else if (arg === '--mermaid') outputMode = 'mermaid';
    else if (!arg.startsWith('-') && !inputPath) inputPath = arg;
    else {
      error(`Unknown or extra argument: ${arg}`);
      return 2;
    }
  }
  if (!inputPath) {
    error('Usage: node validate-dag.mjs <tasks.json> [--check-filename|--no-check-filename] [--check-files] [--frontier|--mermaid] OR --template');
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
    const result = validateDagDocument(doc, { filePath: inputPath, checkFilename });
    if (checkFiles && Array.isArray(doc?.tasks)) {
      const dir = path.dirname(inputPath);
      for (const task of doc.tasks) {
        const rel = normalizeRelPath(task?.file);
        if (!rel) continue;
        try {
          await access(path.join(dir, rel));
        } catch {
          result.errors.push(`file: missing task file "${rel}" beside tasks.json`);
        }
      }
      result.ok = result.errors.length === 0;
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
        frontier: result.frontier,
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
