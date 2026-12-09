import assert from 'node:assert/strict';
import test from 'node:test';
import { validateFixContract } from '../scripts/validate-fix-contract.mjs';

const VALID_CONTRACT = `\`\`\`yaml
root_cause: src/sum.mjs 中 reduce 缺少初始值 0，导致空数组输入抛出 TypeError
evidence: 运行 node --test test/sum.test.mjs 复现 TypeError: Reduce of empty array with no initial value
repro: node --test test/sum.test.mjs
fix_scope: 仅修改 src/sum.mjs 为 reduce 补初始值 0；排除非空数组逻辑与其他工具函数
acceptance: sum([]) 返回 0 且既有非空数组测试保持通过
verification: 重跑 node --test test/sum.test.mjs 及相关回归测试
risks: 无额外接口变更，低回归风险
diagnostic_artifacts: 无
\`\`\``;

test('accepts a valid approved-fix YAML contract', () => {
  const res = validateFixContract(VALID_CONTRACT, { gitState: 'unprepared' });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('rejects missing required fields', () => {
  const missing = `root_cause: null check missing\nevidence: stack trace\n`;
  const res = validateFixContract(missing);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('"repro"')));
  assert.ok(res.errors.some((e) => e.includes('"fix_scope"')));
  assert.ok(res.errors.some((e) => e.includes('"diagnostic_artifacts"')));
});

test('rejects placeholders and speculative root causes', () => {
  const speculative = VALID_CONTRACT
    .replace('src/sum.mjs 中 reduce 缺少初始值 0，导致空数组输入抛出 TypeError', '猜测可能是 reduce 缺初值')
    .replace('重跑 node --test test/sum.test.mjs 及相关回归测试', 'TBD');
  const res = validateFixContract(speculative);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('unverified:')));
  assert.ok(res.errors.some((e) => e.startsWith('placeholder:')));
});

test('accepts contract keys nested under source: block', () => {
  const nested = `\`\`\`yaml
source_kind: approved-fix
source:
  root_cause: src/sum.mjs reduce missing initial value 0
  evidence:
    - node --test test/sum.test.mjs fails on sum([])
  repro: node --test test/sum.test.mjs
  fix_scope:
    - only src/sum.mjs
  acceptance: sum([]) returns 0 and existing tests pass
  verification: rerun node --test test/sum.test.mjs
  risks: low
  diagnostic_artifacts: 无
git_state: unprepared
\`\`\``;
  const res = validateFixContract(nested, { gitState: 'unprepared' });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('rejects unprepared git_state when diagnostic_artifacts lists repo files', () => {
  const withArtifacts = VALID_CONTRACT.replace('diagnostic_artifacts: 无', 'diagnostic_artifacts: test/repro_race.test.ts');
  const bad = validateFixContract(withArtifacts, { gitState: 'unprepared' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.startsWith('git_state:')));

  const good = validateFixContract(withArtifacts, { gitState: 'prepared' });
  assert.equal(good.ok, true, good.errors.join('\n'));
});
