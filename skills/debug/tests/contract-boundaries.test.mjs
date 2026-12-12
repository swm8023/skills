import assert from 'node:assert/strict';
import test from 'node:test';
import { validateFixContract } from '../scripts/validate-fix-contract.mjs';
import { parseSimpleYamlContract } from '../scripts/validate-fix-contract.mjs';

const values = {
  root_cause: 'Cache invalidation skips the locale key',
  evidence: 'The locale probe returned the previous language on both runs',
  repro: 'Run the locale probe twice after switching language',
  fix_scope: 'Invalidate the locale entry only; exclude storage format changes',
  acceptance: 'Both locale probes return the selected language',
  verification: 'Repeat the original probe and the cache regression suite',
  risks: 'Other cache consumers require regression coverage',
  diagnostic_artifacts: 'none',
};
const contract = (overrides = {}) => Object.entries({ ...values, ...overrides })
  .map(([key, value]) => `${key}: ${value}`).join('\n');

for (const [name, raw, options, prefix] of [
  ['YAML null', contract({ evidence: 'null' }), {}, 'missing:'],
  ['quoted empty scalar', contract({ acceptance: '""' }), {}, 'missing:'],
  ['empty sequence', contract({ verification: '[]' }), {}, 'missing:'],
  ['comment-only value', contract({ repro: '# fill after reproduction' }), {}, 'missing:'],
  ['empty literal block', contract({ evidence: '|\n  # no evidence' }), {}, 'missing:'],
  ['empty block with indentation indicator', contract({ evidence: '|2-' }), {}, 'missing:'],
  ['empty list item', contract({ verification: '\n  -' }), {}, 'missing:'],
  ['duplicate key', `${contract()}\nevidence: another observation`, {}, 'syntax:'],
  ['nested key used as required field', contract().replace('evidence:', '  evidence:'), {}, 'syntax:'],
  ['mixed root and source fields', `${contract()}\nsource:\n  repro: different probe`, {}, 'syntax:'],
  ['multiple contract fences', `\`\`\`yaml\n${contract()}\n\`\`\`\n\`\`\`yaml\n${contract()}\n\`\`\``, {}, 'syntax:'],
  ['unknown option state', contract(), { gitState: 'prepare' }, 'git_state:'],
  ['unknown embedded state', `${contract()}\ngit_state: prepare`, {}, 'git_state:'],
  ['conflicting state', `${contract()}\ngit_state: prepared`, { gitState: 'unprepared' }, 'git_state:'],
  ['embedded unprepared with artifacts', `${contract({ diagnostic_artifacts: 'test/locale.mjs' })}\ngit_state: unprepared`, {}, 'git_state:'],
  ['artifact hidden behind none prefix', contract({ diagnostic_artifacts: '未写入，但保留了 test/locale.mjs' }), { gitState: 'unprepared' }, 'git_state:'],
  ['wrong source kind', `${contract()}\nsource_kind: feature`, {}, 'source_kind:'],
  ['non-text input', null, {}, 'syntax:'],
  ['tab indentation', contract().replace('evidence:', '\tevidence:'), {}, 'syntax:'],
  ['inline source instead of block', `source: not-a-contract\n${contract()}`, {}, 'syntax:'],
  ['unknown root line', `${contract()}\nnot a contract field`, {}, 'syntax:'],
]) {
  test(`rejects ${name} and accepts the repaired contract`, () => {
    const bad = validateFixContract(raw, options);
    assert.equal(bad.ok, false, name);
    assert.ok(bad.errors.some((error) => error.startsWith(prefix)), bad.errors.join('\n'));
    const good = validateFixContract(contract(), { gitState: 'unprepared' });
    assert.equal(good.ok, true, good.errors.join('\n'));
  });
}

test('accepts block scalars, lists, quoted hashes and CRLF', () => {
  const raw = contract({
    evidence: '|\n  Probe #2 returned the previous locale\n  The next run did too',
    verification: '\n  - Repeat the locale probe\n  - Run the cache suite',
    repro: '"Run probe #2" # the hash inside quotes is data',
  }).replaceAll('\n', '\r\n');
  const result = validateFixContract(raw, { gitState: 'prepared' });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('accepts exact no-artifact forms and prepared artifact lists', () => {
  for (const value of ['无', 'none', 'null', '[]', '没有', '未写入仓库', '"none"']) {
    const result = validateFixContract(contract({ diagnostic_artifacts: value }), { gitState: 'unprepared' });
    assert.equal(result.ok, true, `${value}: ${result.errors.join('\n')}`);
  }
  const result = validateFixContract(contract({ diagnostic_artifacts: '\n  - test/locale.mjs\n  - src/cache.mjs' }), { gitState: 'prepared' });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('retains the parser export and validation result shape', () => {
  assert.deepEqual(parseSimpleYamlContract(contract()), values);
  const result = validateFixContract(contract());
  assert.deepEqual(Object.keys(result), ['ok', 'errors', 'fields']);
  assert.deepEqual(result.fields, values);
});

test('accepts contract key names inside literal evidence', () => {
  const result = validateFixContract(contract({ evidence: '|\n  root_cause: the probe output\n  evidence: the failing assertion' }));
  assert.equal(result.ok, true, result.errors.join('\n'));
});
