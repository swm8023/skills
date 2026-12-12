import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validateFixContract } from '../scripts/validate-fix-contract.mjs';

const source = await readFile(new URL('../scripts/validate-fix-contract.mjs', import.meta.url), 'utf8');
const valid = `root_cause: Cache key excludes the selected locale
evidence: The locale probe failed on two runs
repro: Switch locale and run the probe
fix_scope: Add locale to the cache key only
acceptance: The probe returns the selected locale
verification: Repeat the probe and cache regressions
risks: Check other cache consumers
diagnostic_artifacts: none`;

function rejects(check, raw, options) {
  assert.equal(check(raw, options).ok, false, 'The negative probe must reject the violation');
}

for (const [name, before, after, raw, options] of [
  ['empty-value guard', '!hasContent(value)', 'false', valid.replace('evidence: The locale probe failed on two runs', 'evidence: null'), {}],
  ['structural error propagation', 'const { fields, metadata, errors } = parseContract(rawText);', 'const { fields, metadata } = parseContract(rawText); const errors = [];', `${valid}\nevidence: a different result`, {}],
  ['artifact/state guard', "gitState === 'unprepared' && fields.diagnostic_artifacts", 'false', valid.replace('diagnostic_artifacts: none', 'diagnostic_artifacts: test/locale.mjs'), { gitState: 'unprepared' }],
]) {
  test(`the negative probe catches removal of ${name}`, async () => {
    rejects(validateFixContract, raw, options);
    assert.equal(source.split(before).length, 2, 'Mutation must change exactly one source location');
    const mutated = source.replace(before, after);
    const { validateFixContract: mutant } = await import(`data:text/javascript,${encodeURIComponent(mutated)}`);
    assert.equal(mutant(valid, { gitState: 'unprepared' }).ok, true);
    assert.throws(() => rejects(mutant, raw, options), assert.AssertionError);
  });
}
