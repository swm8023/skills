#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const KEBAB_DIR_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const KEBAB_MD_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u;
const SUMMARY_RE = /^>\s*摘要[：:]\s*(\S.*)$/u;
const PLACEHOLDER_RE = /\[(?:topic|Topic|具体主题|页面标题|标题|正文|该目录维护的范围[^\]]*)\]/u;

async function readFirstLine(filePath) {
  const fh = await fs.open(filePath, 'r');
  try {
    // Single-byte reads stop at LF without fetching any body bytes.
    const buf = Buffer.alloc(1);
    const bytes = [];
    for (let position = 0; ; position++) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, position);
      if (bytesRead === 0 || buf[0] === 10) break;
      bytes.push(buf[0]);
    }
    return Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/u, '').replace(/\r$/u, '');
  } finally {
    await fh.close();
  }
}

async function walkMarkdown(rootDir, relDir = '') {
  const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
  const entries = await fs.readdir(fullDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  const dirs = [];

  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      dirs.push({ rel, name: ent.name, full: path.join(fullDir, ent.name) });
      const sub = await walkMarkdown(rootDir, rel);
      files.push(...sub.files);
      dirs.push(...sub.dirs);
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
      files.push({ rel, name: ent.name, full: path.join(fullDir, ent.name) });
    }
  }
  return { files, dirs };
}

export async function scanWiki(rootDir) {
  const { files } = await walkMarkdown(rootDir);
  const rows = [];
  for (const f of files) {
    const firstLine = (await readFirstLine(f.full)).trim();
    const m = firstLine.match(SUMMARY_RE);
    rows.push({
      path: f.rel,
      summary: m ? m[1].trim() : null,
      firstLine,
    });
  }
  return rows;
}

function commentStart(text) {
  for (let position = 0; position < text.length; position++) {
    if (text.startsWith('<!--', position)) return position;
    if (text[position] !== '`') continue;
    const length = text.slice(position).match(/^`+/u)[0].length;
    const runs = /`+/gu;
    runs.lastIndex = position + length;
    let closing;
    while ((closing = runs.exec(text))) {
      if (closing[0].length === length) break;
    }
    position = closing ? closing.index + length - 1 : position + length - 1;
  }
  return -1;
}

function stripNonProse(lines, stripComments = true) {
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inComment = false;
  for (const line of lines) {
    if (inFence) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`, 'u');
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    let visible = stripComments ? '' : line;
    let rest = stripComments ? line : '';
    while (rest) {
      if (inComment) {
        const end = rest.indexOf('-->');
        if (end < 0) break;
        inComment = false;
        visible += ' '.repeat(end + 3);
        rest = rest.slice(end + 3);
      } else {
        const start = commentStart(rest);
        if (start < 0) {
          visible += rest;
          break;
        }
        visible += rest.slice(0, start) + ' '.repeat(4);
        inComment = true;
        rest = rest.slice(start + 4);
      }
    }
    const m = visible.match(/^ {0,3}(`{3,}|~{3,})/u);
    if (m) {
      inFence = true;
      fenceChar = m[1][0];
      fenceLen = m[1].length;
      continue;
    }
    out.push(visible);
  }
  return out;
}

export async function validateWiki(rootDir) {
  const errors = [];
  const { files, dirs } = await walkMarkdown(rootDir);
  const fileRelSet = new Set(files.map((f) => f.rel));

  for (const d of dirs) {
    if (!KEBAB_DIR_RE.test(d.name)) {
      errors.push(`naming: directory "${d.rel}" must be lowercase kebab-case`);
    }
    const expectedIndex = `${d.rel}/${d.name}.md`;
    if (!fileRelSet.has(expectedIndex)) {
      errors.push(`index: topic directory "${d.rel}" is missing same-named overview page "${expectedIndex}"`);
    }
  }

  for (const f of files) {
    if (!KEBAB_MD_RE.test(f.name)) {
      errors.push(`naming: file "${f.rel}" must be lowercase kebab-case`);
    }
    const content = (await fs.readFile(f.full, 'utf8')).replace(/^\uFEFF/u, '').replace(/\r\n/g, '\n');
    const lines = content.split('\n');
    const firstLine = (lines[0] ?? '').trim();
    if (!SUMMARY_RE.test(firstLine)) {
      errors.push(`summary: "${f.rel}" first line must start with "> 摘要：..."`);
    }
    const proseLines = stripNonProse(lines, false);
    const hasH1 = stripNonProse(lines).some((l) => /^ {0,3}#[ \t]+\S/u.test(l));
    if (!hasH1) {
      errors.push(`title: "${f.rel}" is missing an H1 "# <title>" heading`);
    }
    if (PLACEHOLDER_RE.test(proseLines.join('\n'))) {
      errors.push(`placeholder: "${f.rel}" contains unreplaced wiki template placeholder`);
    }
  }

  return { ok: errors.length === 0, fileCount: files.length, dirCount: dirs.length, errors };
}

async function main() {
  const [cmd, targetDir = 'docs/wiki'] = process.argv.slice(2);
  if (!cmd || !['scan', 'validate'].includes(cmd)) {
    console.error('Usage: node wiki-tool.mjs <scan|validate> [docs/wiki]');
    process.exit(2);
  }
  try {
    const st = await fs.stat(targetDir);
    if (!st.isDirectory()) throw new Error('not a directory');
  } catch {
    console.error(`Wiki directory not found: ${targetDir}`);
    process.exit(2);
  }

  if (cmd === 'scan') {
    const rows = await scanWiki(targetDir);
    console.log(JSON.stringify({ root: targetDir, count: rows.length, pages: rows }, null, 2));
    process.exit(0);
  }

  const res = await validateWiki(targetDir);
  console.log(JSON.stringify({ root: targetDir, ...res }, null, 2));
  process.exit(res.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
