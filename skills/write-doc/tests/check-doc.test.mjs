import assert from 'node:assert/strict';
import test from 'node:test';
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
