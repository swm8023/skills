import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  buildPathMap,
  collectTags,
  normalizeNote,
  rewriteLinks,
} from '../scripts/normalize-note.mjs';

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL('../scripts/normalize-note.mjs', import.meta.url));

test('normalizes the physical summary line and the minimum publish frontmatter', () => {
  const result = normalizeNote({
    source: '> 摘要：这是可公开的摘要。\n\n# Release Plan\n\n正文。\n',
    sourcePath: 'legacy/release.md',
    targetPath: 'wheelmaker/engineering/release.md',
    date: '2026-09-03',
  });
  assert.equal(result.metadata.description, '这是可公开的摘要。');
  assert.equal(result.metadata.draft, false);
  assert.equal(result.metadata.date, '2026-09-03');
  assert.equal(result.body.startsWith('> 摘要：'), false);
  assert.match(result.content, /^---\ntitle: Release Plan\ndescription: /u);
  assert.match(result.content, /tags: \[\]\ndraft: false\n/u);
});

test('collects frontmatter and inline hierarchical tags without adding aliases', () => {
  const tags = collectTags({ tags: ['system', '#runtime'] }, '正文 #runtime #system/agent and #new/tag\n');
  assert.deepEqual(tags, ['system', 'runtime', 'system/agent', 'new/tag']);
  const result = normalizeNote({
    source: '---\ntitle: Existing\ntags: [system]\naliases: []\n---\n\n正文 #runtime\n',
    sourcePath: 'existing.md',
    targetPath: 'repo/existing.md',
    date: '2026-09-03',
  });
  assert.deepEqual(result.metadata.tags, ['system', 'runtime']);
  assert.equal(Object.hasOwn(result.metadata, 'aliases'), false);
});

test('creates date and English slug for a new note while preserving existing aliases', () => {
  const result = normalizeNote({
    source: '正文。\n',
    title: 'Quartz Publishing Guide',
    aliases: ['发布指南'],
    date: '2026-09-03',
  });
  assert.equal(result.filename, '2026-09-03-quartz-publishing-guide.md');
  assert.deepEqual(result.metadata.aliases, ['发布指南']);
  assert.equal(result.metadata.title, 'Quartz Publishing Guide');
});

test('normalization preserves an existing creation date even when a new date is supplied', () => {
  const result = normalizeNote({
    source: '---\ntitle: Existing\ndate: 2026-03-04\n---\n\n正文。\n',
    sourcePath: 'existing.md',
    date: '2026-12-09',
  });
  assert.equal(result.metadata.date, '2026-03-04');
  assert.equal(result.filename, 'existing.md');
});

test('CLI rewrites a batch candidate using logical paths and reports unresolved links and target collisions', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wiki-normalize-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'input.md');
  const output = path.join(directory, 'output.md');
  const pathMap = path.join(directory, 'path-map.json');
  await writeFile(input, '> 摘要：Overview\n\n[[second#Design|Read]]\n![diagram](diagram.png)\n[[missing]]\n');
  await writeFile(pathMap, JSON.stringify([
    { sourcePath: 'legacy/second.md', targetPath: 'content/Repo/reference/second.md' },
    { sourcePath: 'legacy/diagram.png', targetPath: 'content/assets/Repo/diagram.webp' },
    { sourcePath: 'legacy/duplicate.md', targetPath: 'content/Repo/reference/second.md' },
  ]));
  const args = [cliPath, '--input', input, '--output', output, '--path-map', pathMap, '--date', '2026-09-03', '--title', 'First'];
  await assert.rejects(execFileAsync(process.execPath, args), (error) => {
    assert.match(error.stderr, /--source-path and --target-path/u);
    return true;
  });

  const { stdout } = await execFileAsync(process.execPath, [
    ...args, '--source-path', 'legacy/first.md', '--target-path', 'content/Repo/guide/first.md',
  ]);
  const result = JSON.parse(stdout);
  assert.equal(result.targetPath, 'content/Repo/guide/first.md');
  assert.equal(result.suggestedFilename, '2026-09-03-first.md');
  assert.equal(result.diagnostics.unresolved[0].target, 'missing');
  assert.equal(result.diagnostics.collisions[0].targetPath, 'content/Repo/reference/second.md');
  const candidate = await readFile(output, 'utf8');
  assert.ok(candidate.includes('[[../reference/second#Design|Read]]'));
  assert.ok(candidate.includes('![diagram](../../assets/Repo/diagram.webp)'));
  assert.ok(candidate.includes('[[missing]]'));
});

test('builds a source-to-target map and rewrites Wikilinks, Markdown links, and assets', () => {
  const { map, collisions } = buildPathMap([
    { sourcePath: 'legacy/one.md', targetPath: 'repo/guide/one.md' },
    { sourcePath: 'legacy/two.md', targetPath: 'repo/reference/two.md' },
    { sourcePath: 'legacy/image.png', targetPath: 'content/assets/image.png' },
  ]);
  assert.deepEqual(collisions, []);
  const rewritten = rewriteLinks(
    '[[two|Two]]\n![image](image.png)\n[guide](two.md#part)\n',
    map,
    { sourcePath: 'legacy/one.md', targetPath: 'repo/guide/one.md' },
  );
  assert.match(rewritten.content, /\[\[\.\.\/reference\/two\|Two\]\]/u);
  assert.match(rewritten.content, /!\[image\]\(\.\.\/\.\.\/content\/assets\/image\.png\)/u);
  assert.match(rewritten.content, /\[guide\]\(\.\.\/reference\/two\.md#part\)/u);
  assert.deepEqual(rewritten.unresolved, []);
});

test('reports unresolved local links and target collisions', () => {
  const { collisions } = buildPathMap([
    { sourcePath: 'a.md', targetPath: 'repo/note.md' },
    { sourcePath: 'b.md', targetPath: 'repo/note.md' },
  ]);
  assert.equal(collisions.length, 1);
  const rewritten = rewriteLinks('[[missing]]\n[missing](missing.md)\n', new Map(), {
    sourcePath: 'repo/current.md',
    targetPath: 'repo/current.md',
  });
  assert.equal(rewritten.unresolved.length, 2);
});

test('reports conflicting destinations for one source and leaves references to it unchanged', () => {
  const { map, collisions } = buildPathMap([
    { sourcePath: 'legacy/article.md', targetPath: 'repo/first.md' },
    { sourcePath: './legacy/article.md', targetPath: 'repo/second.md' },
    { sourcePath: 'legacy/article.md', targetPath: 'repo/first.md' },
  ]);
  assert.deepEqual(collisions, [{ sourcePath: 'legacy/article.md', targetPaths: ['repo/first.md', 'repo/second.md'] }]);
  const source = '[[article]] and [Article](article.md)';
  const rewritten = rewriteLinks(source, map, { sourcePath: 'legacy/index.md', targetPath: 'repo/index.md' });
  assert.equal(rewritten.content, source);
  assert.equal(rewritten.unresolved.length, 2);
});

test('rewrites a mapped wiki filename containing a literal percent and preserves external URLs', () => {
  const { map } = buildPathMap([
    { sourcePath: 'legacy/100%.md', targetPath: 'repo/coverage.md' },
  ]);
  const rewritten = rewriteLinks('[[100%]] and [external](https://example.invalid/100%)', map, {
    sourcePath: 'legacy/index.md', targetPath: 'repo/index.md',
  });
  assert.equal(rewritten.content, '[[./coverage]] and [external](https://example.invalid/100%)');
  assert.deepEqual(rewritten.unresolved, []);
});

test('does not rewrite link-shaped text inside fenced code', () => {
  const map = buildPathMap([
    { sourcePath: 'legacy/two.md', targetPath: 'repo/reference/two.md' },
  ]).map;
  const rewritten = rewriteLinks(
    '```md\n[[two]]\n[guide](two.md)\n```\n\n`[[two]]` and [[two]]\n[guide](two.md)\n',
    map,
    { sourcePath: 'legacy/one.md', targetPath: 'repo/guide/one.md' },
  );
  assert.match(rewritten.content, /```md\n\[\[two\]\]\n\[guide\]\(two\.md\)\n```/u);
  assert.match(rewritten.content, /`\[\[two\]\]`/u);
  assert.match(rewritten.content, /\[\[\.\.\/reference\/two\]\]/u);
  assert.match(rewritten.content, /\[guide\]\(\.\.\/reference\/two\.md\)/u);
});
