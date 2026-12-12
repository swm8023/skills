import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validatePreferencesContent } from '../scripts/validate-preferences.mjs';

const source = await readFile(new URL('../scripts/validate-preferences.mjs', import.meta.url), 'utf8');
const valid = await readFile(new URL('fixtures/preferences.md', import.meta.url), 'utf8');
const replaceCleanup = (text) => valid.replace(/^- Cleanup：.*$/m, `- Cleanup：${text}`);

const mutations = [
  {
    name: 'duplicate field rejection',
    from: 'if (seen.has(key)) errors.push', to: 'if (false) errors.push',
    violation: `${valid}\n- Push：永不 push。`, positive: valid,
  },
  {
    name: 'calendar date validation',
    from: 'if (!isCalendarDate(fields[\'最后更新\']))', to: 'if (!DATE_RE.test(fields[\'最后更新\']))',
    violation: valid.replace('2026-12-12', '2026-02-29'), positive: valid.replace('2026-12-12', '2024-02-29'),
  },
  {
    name: 'fenced example isolation',
    from: 'if (marker) {', to: 'if (false) {',
    violation: `\`\`\`markdown\n${valid}\n\`\`\``, positive: valid,
  },
  {
    name: 'baseline deletion rejection',
    from: "const cleanupDeletesBase = deletesBaseline(fields['Cleanup'], baselineBranch);",
    to: 'const cleanupDeletesBase = false;',
    violation: replaceCleanup('合入并 push `main` 后，自动删除 `main`。'), positive: valid,
  },
  {
    name: 'literal branch matching',
    from: 'escapeRegex(baseline)', to: 'baseline',
    violation: replaceCleanup('自动删除 `main`。').replaceAll('`main`', '`release/(stable)`'),
    positive: valid.replaceAll('`main`', '`release/(stable)`'),
  },
];

for (const mutation of mutations) {
  test(`negative probe catches removal of ${mutation.name}`, async () => {
    assert.equal(validatePreferencesContent(mutation.positive).ok, true);
    assert.equal(validatePreferencesContent(mutation.violation).ok, false);
    assert.ok(source.includes(mutation.from), 'mutation must modify an actual control');
    const changed = source.replaceAll(mutation.from, mutation.to);
    assert.notEqual(changed, source);
    const { validatePreferencesContent: mutated } = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
    assert.equal(mutated(mutation.positive).ok, true);
    assert.equal(mutated(mutation.violation).ok, true, 'removing the control must admit the violation caught by the probe');
  });
}
