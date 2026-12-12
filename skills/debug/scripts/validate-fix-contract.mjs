#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const REQUIRED_KEYS = [
  'root_cause',
  'evidence',
  'repro',
  'fix_scope',
  'acceptance',
  'verification',
  'risks',
  'diagnostic_artifacts',
];

const PLACEHOLDER_RE = /\b(?:TBD|TODO)\b|待定|待补充|待确认/iu;
const SPECULATIVE_CAUSE_RE = /猜测|可能原因|大概是|八成是|暂未复现|无法复现/u;
const NONE_ARTIFACT_RE = /^(?:无|none|null|\[\]|没有|未写入(?:仓库)?)$/iu;
const EMPTY_RE = /^(?:null|~|\[\s*\]|\{\s*\}|-)$/iu;
const BLOCK_RE = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?$/u;
const GIT_STATES = ['prepared', 'unprepared'];

function stripComment(value) {
  let quote = null;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quote === '"' && char === '\\') { i += 1; continue; }
    if (char === quote) {
      if (quote === "'" && value[i + 1] === "'") { i += 1; continue; }
      quote = null;
    } else if (!quote && (char === '"' || char === "'") && (i === 0 || /\s/u.test(value[i - 1]))) {
      quote = char;
    } else if (!quote && char === '#' && (i === 0 || /\s/u.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

function unquote(value) {
  return /^(?:"[\s\S]*"|'[\s\S]*')$/u.test(value) ? value.slice(1, -1).trim() : value.trim();
}

function hasContent(value) {
  return value.split('\n').some((line) => {
    const content = unquote(stripComment(line).replace(/^-\s*/u, ''));
    return content !== '' && !EMPTY_RE.test(content) && !BLOCK_RE.test(content);
  });
}

function parseContract(rawText) {
  const errors = [];
  if (typeof rawText !== 'string') {
    return { fields: {}, metadata: {}, errors: ['syntax: contract must be text'] };
  }
  let text = rawText.replace(/^\uFEFF/u, '').replace(/\r\n/g, '\n');
  const fences = [...text.matchAll(/^```(?:ya?ml)?[^\S\n]*\n([\s\S]*?)^```[^\S\n]*$/gmu)]
    .filter((match) => /^\s*(?:root_cause|source)\s*:/mu.test(match[1]));
  if (fences.length > 1) errors.push('syntax: provide one contract, not multiple contract fences');
  if (fences.length) text = fences[0][1];

  const fields = {};
  const metadata = {};
  const lines = text.split('\n');
  const wrapped = lines.some((line) => /^source\s*:/u.test(line));
  const seen = new Set();
  let inSource = false;
  let sourceIndent = null;
  let active = null;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/u.test(line)) continue;
    if (/^\s*\t/u.test(line)) errors.push('syntax: use spaces for contract indentation');
    const indent = line.match(/^ */u)[0].length;
    if (active?.block && indent > active.indent) {
      fields[active.key] += `\n${line.trim()}`;
      continue;
    }
    const match = line.match(/^ *([a-z_]+)\s*:\s*(.*)$/u);
    const key = match?.[1];
    const value = stripComment(match?.[2] ?? '');

    if (indent === 0) {
      inSource = false;
      active = null;
      if (match) {
        if (seen.has(`root:${key}`)) errors.push(`syntax: duplicate key "${key}"`);
        seen.add(`root:${key}`);
      }
      if (key === 'source') {
        if (value) errors.push('syntax: source must be an indented contract block');
        inSource = true;
        continue;
      }
      if (['git_state', 'source_kind', 'wiki_target'].includes(key)) {
        metadata[key] = unquote(value);
        continue;
      }
    }

    if (inSource && sourceIndent === null) sourceIndent = indent;
    const expectedIndent = wrapped ? sourceIndent : 0;
    const atField = match && REQUIRED_KEYS.includes(key) && indent === expectedIndent && (!wrapped || inSource);
    if (atField) {
      if (Object.hasOwn(fields, key)) errors.push(`syntax: duplicate contract key "${key}"`);
      fields[key] = value;
      active = { key, indent, block: BLOCK_RE.test(value) };
      continue;
    }
    if (match && REQUIRED_KEYS.includes(key)) {
      errors.push(`syntax: "${key}" must be a peer contract field`);
      continue;
    }
    if (active && indent > active.indent) {
      fields[active.key] += `\n${line.trim()}`;
    } else if (line.trim() !== '---' && line.trim() !== '...') {
      active = null;
      errors.push('syntax: use plain contract fields or a source block with scalar/list values');
    }
  }
  return { fields, metadata, errors };
}

export function parseSimpleYamlContract(rawText) {
  return parseContract(rawText).fields;
}

export function validateFixContract(rawText, options = {}) {
  const { fields, metadata, errors } = parseContract(rawText);

  for (const key of REQUIRED_KEYS) {
    const value = fields[key] ?? '';
    const noArtifacts = key === 'diagnostic_artifacts' && NONE_ARTIFACT_RE.test(unquote(value));
    if (!value.trim() || (!noArtifacts && !hasContent(value))) {
      errors.push(`missing: required key "${key}" is missing or empty`);
    }
  }

  for (const key of REQUIRED_KEYS) {
    const val = fields[key] ?? '';
    if (!val) continue;
    if (PLACEHOLDER_RE.test(val)) {
      errors.push(`placeholder: "${key}" contains unresolved placeholder`);
    }
    if (['root_cause', 'evidence', 'repro'].includes(key) && SPECULATIVE_CAUSE_RE.test(val)) {
      errors.push(`unverified: "${key}" contains speculative or unverified wording`);
    }
  }

  for (const state of [options.gitState, metadata.git_state]) {
    if (state != null && !GIT_STATES.includes(state)) {
      errors.push('git_state: use "prepared" or "unprepared"');
    }
  }
  if (options.gitState != null && metadata.git_state != null && options.gitState !== metadata.git_state) {
    errors.push('git_state: option conflicts with contract metadata');
  }
  if (metadata.source_kind != null && metadata.source_kind !== 'approved-fix') {
    errors.push('source_kind: use "approved-fix" for debug handoff');
  }
  const gitState = options.gitState ?? metadata.git_state;
  if (gitState === 'unprepared' && fields.diagnostic_artifacts) {
    const art = unquote(stripComment(fields.diagnostic_artifacts));
    if (art && !NONE_ARTIFACT_RE.test(art)) {
      errors.push('git_state: diagnostic_artifacts lists repo files but git_state is "unprepared"');
    }
  }

  return { ok: errors.length === 0, errors, fields };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let useStdin = false;
  let gitState = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--stdin' || arg === '-') {
      useStdin = true;
    } else if (arg === '--git-state' && args[i + 1]) {
      gitState = args[++i];
    } else if (!arg.startsWith('-')) {
      inputPath = arg;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (!useStdin && !inputPath) {
    console.error('Usage: node validate-fix-contract.mjs (<file.yaml> | --stdin) [--git-state prepared|unprepared]');
    process.exit(2);
  }

  const raw = useStdin ? await readStdin() : await readFile(inputPath, 'utf8');
  const result = validateFixContract(raw, { gitState });
  console.log(JSON.stringify({ ok: result.ok, errors: result.errors }, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
