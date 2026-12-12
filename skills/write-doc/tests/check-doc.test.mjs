import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkDoc } from '../scripts/check-doc.mjs';

const ORIG = `---
title: 缓存重试
---

# 缓存重试说明

仅对幂等 GET 请求执行重试，详见 [重试策略](https://example.com/retry)。

\`\`\`ts
// TODO: keep this comment untouched
export const MAX_RETRIES = 3;
\`\`\`
`;

test('accepts a clean edited doc with intact protected blocks', () => {
  const edited = ORIG.replace('执行重试', '重试');
  const res = checkDoc(edited, { beforeMd: ORIG });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('detects modified fenced code block, changed link target, and modified heading', () => {
  const broken = ORIG
    .replace('keep this comment untouched', 'cleaned comment')
    .replace('https://example.com/retry', 'https://example.com/other')
    .replace('# 缓存重试说明', '# 重试说明');
  const res = checkDoc(broken, { beforeMd: ORIG });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('fenced code block')));
  assert.ok(res.errors.some((e) => e.includes('link target')));
  assert.ok(res.errors.some((e) => e.includes('heading #1')));
});

test('detects skipped heading levels, bad link text, and chat/filler residue', () => {
  const sloppy = `# 标题

### 跳级标题

好问题！让我们深入看看，请[点击这里](https://example.com/a)。TBD
`;
  const res = checkDoc(sloppy);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('skipped heading level')));
  assert.ok(res.errors.some((e) => e.includes('link-text')));
  assert.ok(res.errors.some((e) => e.includes('chat-residue')));
  assert.ok(res.errors.some((e) => e.includes('runway-filler')));
  assert.ok(res.errors.some((e) => e.includes('placeholder')));
});

function accepts(check, text, options = {}) {
  const result = check(text, options);
  assert.deepEqual(Object.keys(result).sort(), ['errors', 'ok', 'warnings']);
  assert.equal(result.ok, true, result.errors.join('\n'));
}

function rejects(check, before, after, error, options = {}) {
  accepts(check, before, { beforeMd: before });
  const result = check(after, { beforeMd: before, ...options });
  assert.equal(result.ok, false, `accepted violation: ${after}`);
  assert.ok(result.errors.some((message) => message.includes(error)), result.errors.join('\n'));
  accepts(check, before, { beforeMd: before });
}

const protectionCases = [
  ['inline identifier', '# API\n\n调用 `load_config`。\n', 'load_config', 'save_config', 'inline code'],
  ['multi-backtick span', '# API\n\n调用 ``load`config``。\n', 'load`config', 'save`config', 'inline code'],
  ['inline occurrence removal', '# API\n\n`run` 然后 `run`。\n', ' 然后 `run`', '', 'inline code'],
  ['reference definition', '# API\n\n[接口][api]\n\n[api]: ./api.md\n', './api.md', './other.md', 'link target'],
  ['reference binding', '# API\n\n[接口][a]\n\n[a]: ./a.md\n[b]: ./b.md\n', '[接口][a]', '[接口][b]', 'link target'],
  ['autolink', '# API\n\n<https://example.com/api>\n', '/api>', '/other>', 'link target'],
  ['nested target', '# API\n\n[接口](docs/api(v1).md)\n', '(v1)', '(v2)', 'link target'],
  ['angle target', '# API\n\n[接口](<docs/api guide.md>)\n', 'api guide', 'other guide', 'link target'],
  ['link occurrence removal', '# API\n\n[甲](a.md) 和 [乙](a.md)\n', ' 和 [乙](a.md)', '', 'link target'],
  ['setext heading', '接口\n====\n\n正文。\n', '接口', '配置', 'heading #1'],
  ['indented heading', '  # 接口\n\n正文。\n', '接口', '配置', 'heading #1'],
  ['indented code', '# API\n\n    run --limit=3  \n', 'limit=3', 'limit=4', 'code block'],
  ['indented tilde fence', '# API\n\n  ~~~~sh\nrun --limit=3\n  ~~~~\n', 'limit=3', 'limit=4', 'code block'],
  ['short nested fence', '# API\n\n````md\n```\nrun --limit=3\n````\n', 'limit=3', 'limit=4', 'code block'],
];

for (const [name, before, from, to, error] of protectionCases) {
  test(`protects ${name}: rejects mutation and accepts original`, () => {
    rejects(checkDoc, before, before.replace(from, to), error);
  });
}

test('all existing edit options remain independent and explicit', () => {
  const edits = [
    ['allowFrontmatterEdits', 'title: 缓存重试', 'title: 重试'],
    ['allowCodeEdits', 'MAX_RETRIES = 3', 'MAX_RETRIES = 4'],
    ['allowLinkEdits', '/retry', '/other'],
    ['allowHeadingEdits', '# 缓存重试说明', '# 重试说明'],
  ];
  for (const [flag, from, to] of edits) {
    const after = ORIG.replace(from, to);
    assert.equal(checkDoc(after, { beforeMd: ORIG }).ok, false);
    accepts(checkDoc, after, { beforeMd: ORIG, [flag]: true });
    const unrelated = edits.find(([name]) => name !== flag)[0];
    assert.equal(checkDoc(after, { beforeMd: ORIG, [unrelated]: true }).ok, false);
  }
  accepts(checkDoc, '# API\n\n`new`', { beforeMd: '# API\n\n`old`', allowCodeEdits: true });
});

test('fences require matching character, sufficient length, and a bare closing line', () => {
  for (const fence of ['```js\nx\n~~~', '````js\nx\n```', '```js\nx\n```js']) {
    assert.ok(checkDoc(fence).errors.some((message) => message.includes('unclosed code fence')));
  }
  accepts(checkDoc, '  ~~~js\n# Not a heading\nTODO\n  ~~~~\n');
  accepts(checkDoc, '````md\n```\n# Not a heading\nTODO\n````\n');
});

test('diagnostics report physical lines after YAML and ignore code contents', () => {
  const result = checkDoc('---\ntitle: Test\n---\n# API\n\nTODO\n');
  assert.ok(result.errors.some((message) => message.includes('placeholder: line 6')));
  accepts(checkDoc, '# API\n\n``TODO [here](a.md) `nested` ``\n\n    TODO\n');
  accepts(checkDoc, ORIG.replaceAll('\n', '\r\n'), { beforeMd: ORIG });
});

test('recognizes setext H1 conflicts and keeps heading hierarchy checks with overrides', () => {
  assert.ok(checkDoc('# API\n\nOther\n=====\n').errors.some((message) => message.includes('at most 1 H1')));
  const after = '# API\n\n### Detail\n';
  assert.ok(checkDoc(after, { allowHeadingEdits: true }).errors.some((message) => message.includes('skipped heading level')));
});

test('preserves inline and link multiplicity while permitting prose reordering', () => {
  const before = '# API\n\n`a` [甲](a.md) 和 `b` [乙](b.md)。\n';
  accepts(checkDoc, '# API\n\n`b` [乙](b.md) 和 `a` [甲](a.md)。\n', { beforeMd: before });
  rejects(checkDoc, before, before.replace('`b`', '`a`'), 'inline code');
  rejects(checkDoc, before, before.replace('(b.md)', '(a.md)'), 'link target');
});

test('existing residue checks remain deterministic across repeated calls', () => {
  for (let i = 0; i < 3; i += 1) {
    const errors = checkDoc('# API\n\n[here](a.md)\n[here](b.md)\n标志着协作新时代。\n').errors;
    assert.equal(errors.filter((message) => message.startsWith('link-text:')).length, 2);
    assert.ok(errors.some((message) => message.startsWith('empty-elevation:')));
  }
});

const mutations = [
  ['inline protection disabled', "compareProtected(tokens(before), tokens(after), 'inline code', errors);", '',
    (check) => rejects(check, '# API\n\n`old`', '# API\n\n`new`', 'inline code')],
  ['link protection disabled', "compareProtected(beforeLinks, afterLinks, 'link target', errors);", '',
    (check) => rejects(check, '# API\n\n[x][a]\n[a]: a.md', '# API\n\n[x][a]\n[a]: b.md', 'link target')],
  ['duplicate targets collapsed', "map.set(value, (map.get(value) ?? 0) + 1)", 'map.set(value, 1)',
    (check) => rejects(check, '# API\n\n[a](a.md) [b](a.md)', '# API\n\n[a](a.md)', 'link target')],
  ['short fence accepted', 'close[1].length >= fm[1].length', 'close[1].length >= 3',
    (check) => assert.ok(check('````js\nx\n```').errors.some((message) => message.includes('unclosed code fence')))],
  ['unterminated fence hidden', 'if (after.unclosedFence) errors.push', 'if (false) errors.push',
    (check) => assert.ok(check('```js\nx').errors.some((message) => message.includes('unclosed code fence')))],
  ['frontmatter protection disabled', '!options.allowFrontmatterEdits && before.frontmatter !== after.frontmatter', 'false',
    (check) => rejects(check, '---\nx: 1\n---\n# API', '---\nx: 2\n---\n# API', 'frontmatter')],
];

for (const [name, from, to, probe] of mutations) {
  test(`mutation probe kills ${name}`, async () => {
    const source = await readFile(new URL('../scripts/check-doc.mjs', import.meta.url), 'utf8');
    assert.equal(source.split(from).length, 2, 'mutation must match exactly once');
    probe(checkDoc);
    const encoded = Buffer.from(source.replace(from, to)).toString('base64');
    const mutant = await import(`data:text/javascript;base64,${encoded}`);
    assert.throws(() => probe(mutant.checkDoc), assert.AssertionError, 'probe failed to kill mutant');
  });
}
