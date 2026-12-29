import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = path.resolve(skillRoot, '..');

const ROUTED_SKILLS = [
  'debug',
  'scope',
  'implement',
  'implement-multi-sessions',
  'git-workflow',
  'wiki',
];

const NON_SKILL_CODE_SPANS = new Set([
  'approved-fix',
  'prepare',
  'finalize',
  'docs/wiki',
]);

async function readIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function readCatalog() {
  const entries = await readdir(skillsDir, { withFileTypes: true });
  return new Map(await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const dir = path.join(skillsDir, entry.name);
    const [md, yaml] = await Promise.all([
      readIfExists(path.join(dir, 'SKILL.md')),
      readIfExists(path.join(dir, 'agents/openai.yaml')),
    ]);
    return [entry.name, { md, yaml }];
  })));
}

function frontmatter(md) {
  return (/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(md ?? '')?.[1] ?? '').replace(/\r\n/gu, '\n');
}

function descriptionOf(md) {
  const raw = /^description:[ \t]*(.+)$/mu.exec(frontmatter(md))?.[1]?.trim() ?? '';
  return raw.replace(/^"(.*)"$/u, '$1').replace(/^'(.*)'$/u, '$1');
}

function hasDisableModelInvocation(md) {
  return /^disable-model-invocation:[ \t]*true[ \t]*(?:#.*)?$/mu.test(frontmatter(md));
}

function hasDisallowImplicitYaml(yaml) {
  return /^[ \t]*allow_implicit_invocation:[ \t]*false[ \t]*(?:#.*)?$/mu.test(yaml ?? '');
}

function hasPureManualDescription(md) {
  const desc = descriptionOf(md);
  if (/工作流明确委托/u.test(desc)) return false;
  return /Use only when the user explicitly invokes [\w-]+ by name\.|仅(?:在)?用户(?:明确|主动)?点名|仅限手动触发|仅限用户点名/u.test(desc);
}

function hasRestrictedDescription(md) {
  const desc = descriptionOf(md);
  return hasPureManualDescription(md) ||
    (/仅(?:在)?用户(?:明确|主动)?点名.*工作流明确委托/u.test(desc) && /不要.*自动触发|禁止.*自动触发/u.test(desc));
}

function isPureManual({ md }) {
  return hasDisableModelInvocation(md) ||
    hasPureManualDescription(md) ||
    /Use only when the user explicitly invokes [\w-]+ by name\.|仅限手动触发|仅限用户点名|用于用户主动点名/u.test(md ?? '');
}

function isManual(metadata) {
  return isPureManual(metadata) || hasDisallowImplicitYaml(metadata.yaml);
}

function extractBody(active) {
  return active.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '');
}

function extractReferencedSkills(active) {
  const body = extractBody(active);
  const bullets = body.split(/\r?\n/u).filter((line) => /^-\s+/u.test(line));
  assert.ok(bullets.length >= 3, 'restore routing bullet rules in body');
  const refs = new Set();
  for (const line of bullets) {
    for (const match of line.matchAll(/`([a-z][a-z0-9/-]*)`/gu)) {
      const token = match[1];
      if (!NON_SKILL_CODE_SPANS.has(token)) refs.add(token);
    }
  }
  return [...refs];
}

function validateTargets(active, catalog) {
  const refs = extractReferencedSkills(active);
  for (const name of refs) {
    assert.ok(catalog.get(name)?.md, `restore ${name}/SKILL.md or correct the route target`);
  }
  for (const name of ROUTED_SKILLS) {
    assert.ok(refs.includes(name), `restore route to ${name}`);
  }
}

function validateManualRoutes(active, catalog) {
  const manualOnly = [...catalog].filter(([, metadata]) => isManual(metadata)).map(([name]) => name);
  assert.ok(manualOnly.length > 0, 'expected manual-only skills in repository');
  const refs = new Set(extractReferencedSkills(active));
  const calls = new Set([...active.matchAll(/(?:调用|用|走)[ \t]*`?([a-z][a-z0-9-]*)`?/gu)].map((match) => match[1]));
  for (const name of manualOnly) {
    assert.ok(!refs.has(name) && !calls.has(name),
      `remove automatic route to manual-only skill "${name}"; require explicit user invocation`);
  }
}

function validateInvocationContracts(catalog) {
  const pureManual = [];
  for (const [name, metadata] of catalog) {
    if (isPureManual(metadata)) {
      pureManual.push(name);
      assert.ok(hasDisableModelInvocation(metadata.md),
        `pure manual-only skill "${name}" must declare disable-model-invocation: true in SKILL.md frontmatter`);
      assert.ok(hasDisallowImplicitYaml(metadata.yaml),
        `pure manual-only skill "${name}" must declare allow_implicit_invocation: false in agents/openai.yaml`);
      assert.ok(hasPureManualDescription(metadata.md),
        `pure manual-only skill "${name}" must state explicit manual-only invocation in SKILL.md description`);
    } else if (hasDisallowImplicitYaml(metadata.yaml)) {
      assert.ok(!hasDisableModelInvocation(metadata.md),
        `workflow-delegatable skill "${name}" must not set disable-model-invocation: true`);
      assert.ok(hasRestrictedDescription(metadata.md),
        `implicit-restricted skill "${name}" must prohibit ordinary auto-triggering in SKILL.md description`);
    }
  }
  assert.ok(pureManual.length > 0, 'expected pure manual-only skills in repository');
}

function validateCoreContracts(active) {
  const fm = frontmatter(active);
  assert.match(fm, /^name:[ \t]*read-first-before-coding$/mu, 'preserve skill name in frontmatter');
  const desc = descriptionOf(active);
  assert.match(desc, /\bTRIGGER\b/u, 'preserve explicit TRIGGER contract in description');
  assert.match(desc, /\bSKIP\b/u, 'preserve explicit SKIP boundary in description');
  assert.match(active, /^# read-first-before-coding$/mu, 'restore the public title');
  assert.match(active, /<SUBAGENT-STOP>\s*[^<]*subagent[^<]*跳过[^<]*<\/SUBAGENT-STOP>/u,
    'restore the complete subagent stop block');
  assert.match(active, /先加载\/调用/u, 'preserve load-before-execute rule');
  assert.match(active, /直接修\/直接做.*不等于方案批准/u, 'preserve anti-bypass hard gate');
  assert.match(active, /批准修复方案.*优先走\s*`implement`.*而非重回\s*`debug`/u,
    'preserve approved-fix priority over debug');
  assert.match(active, /只读.*不调\s*`git-workflow`/u, 'preserve read-only git-workflow guard');
}

const [active, catalog] = await Promise.all([
  readFile(path.join(skillRoot, 'SKILL.md'), 'utf8'),
  readCatalog(),
]);

test('every skill referenced as a route target in read-first-before-coding exists on disk', () => {
  validateTargets(active, catalog);
});

test('manual-only skills in repo are never listed as automatic route targets', () => {
  validateManualRoutes(active, catalog);
});

test('restricted skills enforce cross-harness invocation declarations', () => {
  validateInvocationContracts(catalog);
});

test('read-first-before-coding preserves trigger metadata, subagent stop, and hard-gate contracts', () => {
  validateCoreContracts(active);
});

test('route checks reject missing, unknown, and dropped targets', () => {
  const missing = new Map(catalog);
  missing.delete('debug');
  assert.throws(() => validateTargets(active, missing), /restore debug\/SKILL\.md/u);
  assert.throws(() => validateTargets(active.replace('`wiki`', '`missing-skill`'), catalog),
    /restore missing-skill\/SKILL\.md/u);
  assert.throws(() => validateTargets(active.replace('`wiki`', '`debug`'), catalog),
    /restore route to wiki/u);
  validateTargets(active, catalog);
});

test('manual-only checks reject leaked sibling routes and whitespace invocation regressions', () => {
  for (const [name, metadata] of catalog) {
    if (!isManual(metadata)) continue;
    assert.throws(() => validateManualRoutes(active.replace('`wiki`', `\`${name}\``), catalog),
      /remove automatic route/u);
    for (const verb of ['调用', '用', '走']) {
      for (const gap of ['', ' ', '\t']) {
        assert.throws(() => validateManualRoutes(`${active}\n- ${verb}${gap}\`${name}\``, catalog),
          /remove automatic route/u);
      }
    }
  }
  validateManualRoutes(active, catalog);
});

test('each manual-only declaration independently blocks automatic routing', () => {
  const declarations = [
    { md: '---\nname: fixture\ndisable-model-invocation: true # manual\n---\n', yaml: null },
    { md: '# fixture', yaml: 'policy:\n  allow_implicit_invocation: false # manual\n' },
    { md: 'Use only when the user explicitly invokes fixture by name.', yaml: null },
    { md: '仅限手动触发', yaml: null },
    { md: '仅限用户点名', yaml: null },
  ];
  for (const metadata of declarations) {
    const fixtureCatalog = new Map(catalog).set('fixture', metadata);
    assert.equal(isManual(metadata), true);
    assert.throws(() => validateManualRoutes(active.replace('`wiki`', '`fixture`'), fixtureCatalog),
      /manual-only skill "fixture"/u);
    validateManualRoutes(active, fixtureCatalog);
  }
  for (const metadata of [
    { md: '---\nname: fixture\ndisable-model-invocation: false\n---\n', yaml: null },
    { md: '# fixture\n`disable-model-invocation: true`', yaml: 'policy:\n  allow_implicit_invocation: true\n' },
    { md: '# fixture', yaml: '# allow_implicit_invocation: false\n' },
  ]) assert.equal(isManual(metadata), false);
});

test('cross-harness contract checks reject partial manual-only or vague delegated declarations', () => {
  const fullManual = {
    md: '---\nname: fixture\ndescription: Manually run fixture. Use only when the user explicitly invokes fixture by name.\ndisable-model-invocation: true\n---\n',
    yaml: 'policy:\n  allow_implicit_invocation: false\n',
  };
  validateInvocationContracts(new Map(catalog).set('fixture', fullManual));
  assert.throws(() => validateInvocationContracts(new Map(catalog).set('fixture', {
    md: fullManual.md.replace('disable-model-invocation: true\n', ''),
    yaml: fullManual.yaml,
  })), /disable-model-invocation: true/u);
  assert.throws(() => validateInvocationContracts(new Map(catalog).set('fixture', {
    md: fullManual.md,
    yaml: null,
  })), /allow_implicit_invocation: false/u);
  assert.throws(() => validateInvocationContracts(new Map(catalog).set('fixture', {
    md: '---\nname: fixture\ndescription: Run fixture whenever helpful.\ndisable-model-invocation: true\n---\n',
    yaml: fullManual.yaml,
  })), /SKILL\.md description/u);
  assert.throws(() => validateInvocationContracts(new Map(catalog).set('fixture', {
    md: '---\nname: fixture\ndescription: 用户点名或工作流明确委托时使用。\n---\n',
    yaml: fullManual.yaml,
  })), /prohibit ordinary auto-triggering/u);
});

test('core contract checks reject metadata, stop block, and hard-gate loss', () => {
  const violations = [
    active.replace('name: read-first-before-coding', 'name: changed'),
    active.replace('TRIGGER', 'Use'),
    active.replace('SKIP', 'Ignore'),
    active.replace('# read-first-before-coding', '# changed'),
    active.replace('</SUBAGENT-STOP>', ''),
    active.replace('subagent 跳过', 'subagent 执行'),
    active.replace('先加载/调用', '直接执行'),
    active.replace('“直接修/直接做”不等于方案批准', '用户优先'),
    active.replace('优先走 `implement` 而非重回 `debug`', '回到 `debug`'),
    active.replace('纯只读查询与对话不调 `git-workflow`', '全程调 `git-workflow`'),
  ];
  for (const violation of violations) assert.throws(() => validateCoreContracts(violation));
  validateCoreContracts(active);
});

test('all checks accept LF and CRLF with real route metadata', () => {
  for (const text of [active.replace(/\r\n/gu, '\n'), active.replace(/\r?\n/gu, '\r\n')]) {
    validateTargets(text, catalog);
    validateManualRoutes(text, catalog);
    validateCoreContracts(text);
  }
});
