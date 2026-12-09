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
const NONE_ARTIFACT_RE = /^(?:无|none|null|\[\]|没有|未写入.*)$/iu;

export function parseSimpleYamlContract(rawText) {
  let text = rawText.replace(/\r\n/g, '\n');
  const fences = [...text.matchAll(/```(?:ya?ml)?\n([\s\S]*?)```/gu)];
  const matchingFence = fences.find((m) => /\broot_cause\s*:/u.test(m[1]));
  if (matchingFence) {
    text = matchingFence[1];
  }

  const fields = {};
  let currentKey = null;
  let currentIndent = 0;
  for (const line of text.split('\n')) {
    const keyMatch = line.match(/^(\s*)([a-z_]+)\s*:\s*(.*)$/u);
    if (keyMatch && REQUIRED_KEYS.includes(keyMatch[2])) {
      currentKey = keyMatch[2];
      currentIndent = keyMatch[1].length;
      fields[currentKey] = keyMatch[3].trim();
      continue;
    }
    if (currentKey && line.trim() !== '') {
      const indent = line.match(/^(\s*)/u)[1].length;
      if (indent > currentIndent) {
        fields[currentKey] = fields[currentKey]
          ? `${fields[currentKey]}\n${line.trim()}`
          : line.trim();
        continue;
      }
      currentKey = null;
    }
  }
  return fields;
}

export function validateFixContract(rawText, options = {}) {
  const errors = [];
  const fields = parseSimpleYamlContract(rawText);

  for (const key of REQUIRED_KEYS) {
    if (!(key in fields) || !fields[key].trim()) {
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

  if (options.gitState === 'unprepared' && fields.diagnostic_artifacts) {
    const art = fields.diagnostic_artifacts.trim();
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
