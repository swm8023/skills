import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function checkContract(skill) {
  assert.match(skill, /^---\r?\nname: wiki\r?\ndescription: 在需要沉淀、查找、整理或迁移项目长期知识时使用；维护 docs\/wiki 下的项目 wiki，包括架构、约定、术语、流程、决策背景、模块知识和现有文档转入 wiki。\r?\n---/u);
  assert.match(skill, /^# wiki$/mu);
  assert.match(skill, /scripts\/wiki-tool\.mjs/u);
  assert.match(skill, /\[write-doc\]\(\.\.\/write-doc\/SKILL\.md\)/u);
  assert.match(skill, /`scope`\s*\/\s*`implement`/u);
  assert.match(skill, /wiki 落地判断/u);
}

test('wiki keeps metadata, packaged script and write-doc delegation contract', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  checkContract(skill);
  for (const [before, after] of [
    ['name: wiki', 'name: changed'],
    ['description: 在需要', 'description: 改为'],
    ['# wiki', '# changed'],
    ['scripts/wiki-tool.mjs', 'scripts/missing.mjs'],
    ['../write-doc/SKILL.md', '../changed/SKILL.md'],
    ['`scope` / `implement`', '`scope`'],
    ['wiki 落地判断', 'changed'],
  ]) {
    assert.notEqual(skill.replaceAll(before, after), skill);
    assert.throws(() => checkContract(skill.replaceAll(before, after)), { code: 'ERR_ASSERTION' });
  }
  await access(path.join(skillRoot, 'scripts/wiki-tool.mjs'));
  const dependency = skill.match(/\[write-doc\]\(([^)]+)\)/u)[1];
  await access(path.resolve(skillRoot, dependency));
});
