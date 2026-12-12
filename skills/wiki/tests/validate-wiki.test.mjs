import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanWiki, validateWiki } from '../scripts/wiki-tool.mjs';
import { fixture, page } from './helpers.mjs';

test('validates a dummy repository docs/wiki tree, including nested overviews', async (t) => {
  const root = await fixture(t, {
    'docs/wiki/topic/topic.md': page,
    'docs/wiki/topic/page.md': page,
    'docs/wiki/topic/sub/sub.md': page,
  });
  assert.deepEqual(await validateWiki(path.join(root, 'docs/wiki')), {
    ok: true, fileCount: 3, dirCount: 2, errors: [],
  });
});

test('scans sorted paths, summaries and first lines without returning body', async (t) => {
  const root = await fixture(t, {
    'topic/topic.md': page,
    'topic/page.md': '> 摘要：另一个虚构主题。\n\n# Dummy\n\nBODY_SENTINEL\n',
  });
  assert.deepEqual(await scanWiki(root), [
    { path: 'topic/page.md', summary: '另一个虚构主题。', firstLine: '> 摘要：另一个虚构主题。' },
    { path: 'topic/topic.md', summary: '虚构主题。', firstLine: '> 摘要：虚构主题。' },
  ]);
  assert.equal((await validateWiki(root)).ok, true);
});

test('rejects missing overview, bad names, missing summary and placeholders', async (t) => {
  const root = await fixture(t, { 'BadTopic/My_Page.md': '# [页面标题]\n\n虚构内容。\n' });
  const res = await validateWiki(root);
  assert.equal(res.ok, false);
  for (const fragment of [
    'directory "BadTopic" must be lowercase kebab-case',
    'missing same-named overview page',
    'file "BadTopic/My_Page.md" must be lowercase kebab-case',
    'summary:', 'placeholder:',
  ]) assert.ok(res.errors.some((e) => e.includes(fragment)), fragment);
});

test('each structural violation fails independently and its repair passes', async (t) => {
  const cases = [
    ['summary', 'page.md', '# Dummy\n'],
    ['summary', 'page.md', '> 摘要：   \n# Dummy\n'],
    ['title', 'page.md', '> 摘要：虚构主题。\n\n## Dummy\n'],
    ['title', 'page.md', '> 摘要：虚构主题。\n\n```md\n# Dummy\n```\n'],
    ['title', 'page.md', '> 摘要：虚构主题。\n\n~~~md\n# Dummy\n~~~\n'],
    ['placeholder', 'page.md', '> 摘要：虚构主题。\n\n# Dummy\n\n[正文]\n'],
    ['placeholder', 'page.md', '> 摘要：虚构主题。\n\n# [标题]\n'],
    ['naming', 'Page.md', page],
    ['naming', 'page.MD', page],
    ['naming', 'bad_name.md', page],
  ];
  for (const [code, name, content] of cases) {
    const root = await fixture(t, { [name]: content });
    const bad = await validateWiki(root);
    assert.equal(bad.ok, false, `${code}: ${name}`);
    assert.ok(bad.errors.some((e) => e.startsWith(`${code}:`)), bad.errors.join('\n'));
    await fs.unlink(path.join(root, name));
    await fs.writeFile(path.join(root, 'page.md'), page);
    assert.equal((await validateWiki(root)).ok, true, `repair: ${code}: ${name}`);
  }
});

test('each topic, including empty or nested directories, needs its own overview', async (t) => {
  const root = await fixture(t, { 'topic/topic.md': page });
  await fs.mkdir(path.join(root, 'topic/sub'));
  const bad = await validateWiki(root);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors, [
    'index: topic directory "topic/sub" is missing same-named overview page "topic/sub/sub.md"',
  ]);
  await fs.writeFile(path.join(root, 'topic/sub/sub.md'), page);
  assert.equal((await validateWiki(root)).ok, true);
});

test('scan reads a complete UTF-8 first line, with BOM, CRLF or no newline', async (t) => {
  for (const ending of ['\r\nBODY_SENTINEL', '\nBODY_SENTINEL', '']) {
    const firstLine = `> 摘要：${'虚构。'.repeat(600)}`;
    const root = await fixture(t, { 'page.md': `\uFEFF${firstLine}${ending}` });
    assert.deepEqual(await scanWiki(root), [
      { path: 'page.md', summary: '虚构。'.repeat(600), firstLine },
    ]);
  }
});

test('scan never requests bytes from the body', async (t) => {
  const firstLine = '> 摘要：虚构主题。\n';
  const root = await fixture(t, { 'page.md': `${firstLine}BODY_SENTINEL` });
  const originalOpen = fs.open;
  const reads = [];
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await originalOpen(...args);
    return {
      async read(buffer, offset, length, position) {
        reads.push({ length, position });
        return handle.read(buffer, offset, length, position);
      },
      close: () => handle.close(),
    };
  });
  await scanWiki(root);
  assert.ok(reads.length > 0, 'observe actual filesystem read calls');
  for (const { length, position } of reads) {
    assert.ok(position + length <= Buffer.byteLength(firstLine), 'body read requested');
  }
});

test('ignores code examples but rejects template placeholders in actual prose', async (t) => {
  for (const marker of ['```', '~~~']) {
    const root = await fixture(t, { 'page.md': `${page}\n${marker}md\n# [页面标题]\n[正文]\n${marker}\n` });
    assert.equal((await validateWiki(root)).ok, true);
    await fs.appendFile(path.join(root, 'page.md'), '\n[正文]\n');
    assert.ok((await validateWiki(root)).errors.some((e) => e.startsWith('placeholder:')));
  }
});

test('supports valid title indentation and ignores headings inside HTML comments', async (t) => {
  const root = await fixture(t, { 'page.md': '> 摘要：虚构主题。\n<!--\n# Dummy\n-->\n' });
  assert.ok((await validateWiki(root)).errors.some((e) => e.startsWith('title:')));
  await fs.appendFile(path.join(root, 'page.md'), '\n   # Dummy\n');
  assert.equal((await validateWiki(root)).ok, true);
});

test('requires a real title outside indented code, unclosed fences and comments', async (t) => {
  for (const body of [
    '    # Dummy\n', 'prefix # Dummy\n',
    '````md\n```\n# Dummy\n', '~~~md\n```\n# Dummy\n',
    '<!-- # Dummy -->\n', '<!--\n```\n# Dummy\n-->\n', '<!-- --># Dummy\n',
  ]) {
    const root = await fixture(t, { 'page.md': `> 摘要：虚构主题。\n${body}` });
    assert.ok((await validateWiki(root)).errors.some((e) => e.startsWith('title:')));
    await fs.writeFile(path.join(root, 'page.md'), page);
    assert.equal((await validateWiki(root)).ok, true);
  }
  const root = await fixture(t, { 'page.md': `${page}\n<!-- [正文] -->\n` });
  assert.ok((await validateWiki(root)).errors.some((e) => e.startsWith('placeholder:')));
});

test('inline code mentioning comment syntax does not swallow a later title', async (t) => {
  for (const literal of ['`<!--`', '`` `<!--` ``']) {
    const root = await fixture(t, { 'page.md': `> 摘要：虚构主题。\n\n${literal}\n\n# Dummy\n` });
    assert.equal((await validateWiki(root)).ok, true);
  }
});

test('does not follow directory links, including links to invalid dummy pages', async (t) => {
  const root = await fixture(t, { 'outside/page.md': 'invalid' });
  const wiki = path.join(root, 'docs/wiki');
  await fs.mkdir(wiki, { recursive: true });
  await fs.symlink(path.join(root, 'outside'), path.join(wiki, 'linked'), 'junction');
  assert.deepEqual(await scanWiki(wiki), []);
  assert.deepEqual(await validateWiki(wiki), { ok: true, fileCount: 0, dirCount: 0, errors: [] });
});

test('handles empty roots and files, and excludes hidden entries and non-Markdown assets', async (t) => {
  const root = await fixture(t);
  assert.deepEqual(await scanWiki(root), []);
  assert.deepEqual(await validateWiki(root), { ok: true, fileCount: 0, dirCount: 0, errors: [] });
  await fs.mkdir(path.join(root, '.hidden'));
  await fs.writeFile(path.join(root, '.hidden/bad.md'), 'invalid');
  await fs.writeFile(path.join(root, '.hidden.md'), 'invalid');
  await fs.writeFile(path.join(root, 'asset.txt'), 'invalid');
  assert.deepEqual(await validateWiki(root), { ok: true, fileCount: 0, dirCount: 0, errors: [] });
  await fs.writeFile(path.join(root, 'empty.md'), '');
  assert.deepEqual(await scanWiki(root), [{ path: 'empty.md', summary: null, firstLine: '' }]);
  const bad = await validateWiki(root);
  assert.ok(bad.errors.some((e) => e.startsWith('summary:')));
  assert.ok(bad.errors.some((e) => e.startsWith('title:')));
});

test('accepts BOM/CRLF, keeps API error behavior, and never rewrites files', async (t) => {
  const content = `\uFEFF${page.replaceAll('\n', '\r\n')}`;
  const root = await fixture(t, { 'page.md': content });
  const before = await fs.readFile(path.join(root, 'page.md'));
  assert.equal((await validateWiki(root)).ok, true);
  await scanWiki(root);
  assert.deepEqual(await fs.readFile(path.join(root, 'page.md')), before);
  await assert.rejects(validateWiki(path.join(root, 'missing')), { code: 'ENOENT' });
  await assert.rejects(scanWiki(path.join(root, 'missing')), { code: 'ENOENT' });
});

test('the project knowledge base still passes validation', async () => {
  const docs = fileURLToPath(new URL('../../../docs/wiki/', import.meta.url));
  const result = await validateWiki(docs);
  assert.equal(result.ok, true, result.errors.join('\n'));
});
