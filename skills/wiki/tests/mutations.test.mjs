import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as production from '../scripts/wiki-tool.mjs';
import { fixture, page } from './helpers.mjs';

const source = await fs.readFile(new URL('../scripts/wiki-tool.mjs', import.meta.url), 'utf8');

async function mutant(t, before, after) {
  assert.equal(source.split(before).length, 2, 'mutation must change exactly one site');
  const root = await fixture(t, { 'tool.mjs': source.replace(before, after) });
  return import(pathToFileURL(path.join(root, 'tool.mjs')).href);
}

async function checkRejection(api, root, code) {
  const result = await api.validateWiki(root);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.startsWith(`${code}:`)));
}

test('mutation probes detect disabled or bypassed validation guards', async (t) => {
  const cases = [
    ['summary', "if (!SUMMARY_RE.test(firstLine))", 'if (false)', { 'page.md': '# Dummy\n' }],
    ['title', 'if (!hasH1)', 'if (false)', { 'page.md': '> 摘要：虚构主题。\n' }],
    ['index', 'if (!fileRelSet.has(expectedIndex))', 'if (false)', { 'topic/page.md': page }],
    ['naming', 'if (!KEBAB_DIR_RE.test(d.name))', 'if (false)', { 'Bad/page.md': page }],
    ['naming', 'if (!KEBAB_MD_RE.test(f.name))', 'if (false)', { 'Bad.md': page }],
    ['placeholder', "if (PLACEHOLDER_RE.test(proseLines.join('\\n')))", 'if (false)', { 'page.md': `${page}\n[正文]\n` }],
    ['placeholder', '页面标题|标题|正文', '页面标题|正文', { 'page.md': '> 摘要：虚构主题。\n# [标题]\n' }],
    ['naming', "ent.name.toLowerCase().endsWith('.md')", "ent.name.endsWith('.md')", { 'page.MD': page }],
    ['title', 'const start = commentStart(rest);', 'const start = -1;', { 'page.md': '> 摘要：虚构主题。\n<!--\n# Dummy\n-->\n' }],
    ['title', 'const hasH1 = stripNonProse(lines).some', 'const hasH1 = lines.some', { 'page.md': '> 摘要：虚构主题。\n```md\n# Dummy\n```\n' }],
  ];
  for (const [code, before, after, files] of cases) {
    await t.test(`${code}: ${before}`, async (t) => {
      const root = await fixture(t, files);
      await checkRejection(production, root, code);
      const changed = await mutant(t, before, after);
      await assert.rejects(checkRejection(changed, root, code), { code: 'ERR_ASSERTION' });
      const valid = await fixture(t, { 'topic/topic.md': page, 'topic/page.md': page });
      assert.equal((await production.validateWiki(valid)).ok, true);
      assert.equal((await changed.validateWiki(valid)).ok, true);
    });
  }
});

test('mutation probe detects reintroduced first-line truncation', async (t) => {
  const firstLine = `> 摘要：${'虚构。'.repeat(200)}`;
  const root = await fixture(t, { 'page.md': `${firstLine}\nBODY_SENTINEL` });
  const probe = async (api) => {
    const [row] = await api.scanWiki(root);
    assert.equal(row.firstLine.length, firstLine.length);
    assert.equal(row.firstLine, firstLine);
  };
  await probe(production);
  const changed = await mutant(t, 'for (let position = 0; ; position++)', 'for (let position = 0; position < 1024; position++)');
  await assert.rejects(probe(changed), { code: 'ERR_ASSERTION' });
});

test('mutation probe detects reintroduced body over-read', async (t) => {
  const firstLine = '> 摘要：虚构主题。\n';
  const root = await fixture(t, { 'page.md': `${firstLine}BODY_SENTINEL` });
  const changed = await mutant(t, 'Buffer.alloc(1)', 'Buffer.alloc(1024)');
  const originalOpen = fs.open;
  let requests = [];
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await originalOpen(...args);
    return {
      async read(buffer, offset, length, position) {
        requests.push({ length, position });
        return handle.read(buffer, offset, length, position);
      },
      close: () => handle.close(),
    };
  });
  const probe = async (api) => {
    requests = [];
    await api.scanWiki(root);
    assert.ok(requests.length > 0);
    assert.ok(requests.every(({ length, position }) => position + length <= Buffer.byteLength(firstLine)));
  };
  await probe(production);
  await assert.rejects(probe(changed), { code: 'ERR_ASSERTION' });
});
