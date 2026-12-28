import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = path.resolve(skillRoot, '..');

const ROUTED_SKILLS = [
  'handoff',
  'implement',
  'implement-multi-sessions',
  'debug',
  'wiki',
  'pubwiki-markdown',
  'scope',
  'git-workflow',
];

// Skills bundled directly by WheelMaker Hub (system:wheelmaker) rather than
// shipped as sibling directories in this repository.
const BUILTIN_ROUTED_SKILLS = new Set([
  'handoff',
  'pubwiki-markdown',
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
  return /^description:[ \t]*(.+)$/mu.exec(frontmatter(md))?.[1]?.trim() ?? '';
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

function routes(active) {
  const section = /^## 路由\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(active)?.[1];
  assert.ok(section, 'restore the routing section');
  const rows = section.split(/\r?\n/u).filter((line) => /^\|\s*\d+/u.test(line)).map((line) => {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    assert.equal(cells.length, 3, 'use order, condition, and target columns');
    const [order, condition, target] = cells;
    assert.ok(condition, 'restore the route condition');
    return { order: Number(order), condition, target };
  });
  assert.deepEqual(rows.map((row) => row.order), Array.from({ length: 10 }, (_, i) => i + 1),
    'restore all ten routes in their original order');
  return rows;
}

function staticTargets(active) {
  const dynamic = new Map([[1, '用户点名的 skill'], [2, '—'], [10, '匹配且可自动调用的 skill']]);
  return routes(active).flatMap(({ order, target }) => {
    if (dynamic.has(order)) {
      assert.equal(target, dynamic.get(order), 'preserve explicit invocation and manual-only filtering');
      return [];
    }
    assert.match(target, /^`[a-z][a-z0-9-]*`(?:、`[a-z][a-z0-9-]*`)*$/u,
      'list literal skill names in the target column');
    return [...target.matchAll(/`([^`]+)`/gu)].map((match) => match[1]);
  });
}

function validateTargets(active, catalog) {
  const targets = staticTargets(active);
  for (const name of targets) {
    if (BUILTIN_ROUTED_SKILLS.has(name)) continue;
    assert.ok(catalog.get(name)?.md, `restore ${name}/SKILL.md or correct the route target`);
  }
  for (const name of ROUTED_SKILLS) {
    assert.ok(targets.includes(name), `restore the actual route to ${name}; a mention is insufficient`);
  }
}

function validateManualRoutes(active, catalog) {
  const manualOnly = [...catalog].filter(([, metadata]) => isManual(metadata)).map(([name]) => name);
  assert.ok(manualOnly.length > 0, 'expected manual-only skills in repository');
  const targets = staticTargets(active);
  const calls = [...active.matchAll(/(?:调用|用)[ \t]*`([a-z][a-z0-9-]*)`/gu)].map((match) => match[1]);
  for (const name of manualOnly) {
    assert.ok(!targets.includes(name) && !calls.includes(name),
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

function validatePriority(active) {
  assert.deepEqual(routes(active).map(({ target }) => target), [
    '用户点名的 skill', '—', '`handoff`', '`implement`、`implement-multi-sessions`', '`debug`',
    '`wiki`、`pubwiki-markdown`', '`scope`', '`git-workflow`',
    '`implement`', '匹配且可自动调用的 skill',
  ], 'restore routing priority: approved implementation before new bugs, then unresolved scope');
}

function validateGuardrails(active) {
  assert.equal(frontmatter(active), 'name: auto-using-skills\n' +
    'description: Use at the start of every task to select applicable skills. Routes bugs to debug and unclear changes to scope; never auto-selects manual-only review-spec, review-code, or git-check.',
  'preserve public skill metadata');
  assert.match(active, /^# auto-using-skills$/mu, 'restore the public title');
  assert.match(active, /<SUBAGENT-STOP>\s*[^<]*subagent[^<]*跳过[^<]*<\/SUBAGENT-STOP>/u,
    'restore the complete subagent stop block');
  for (const token of ['disable-model-invocation: true', 'allow_implicit_invocation: false',
    'agents/openai.yaml', '$skill-name', '/skill-name']) {
    assert.ok(active.includes(token), `restore invocation guardrail ${token}`);
  }
}

const [active, catalog] = await Promise.all([
  readFile(path.join(skillRoot, 'SKILL.md'), 'utf8'), readCatalog(),
]);

test('every local skill referenced as a route target in auto-using-skills exists on disk', () => {
  validateTargets(active, catalog);
});

test('manual-only skills in repo are never listed as automatic route targets', () => {
  validateManualRoutes(active, catalog);
});

test('restricted skills enforce cross-harness invocation declarations', () => {
  validateInvocationContracts(catalog);
});

test('auto-using-skills preserves subagent stop and manual-only invocation guardrails', () => {
  validateGuardrails(active);
});

test('route targets preserve the original priority', () => {
  validatePriority(active);
});

test('route checks reject missing, unknown, disguised, and reordered targets', () => {
  const missing = new Map(catalog);
  missing.delete('debug');
  assert.throws(() => validateTargets(active, missing), /restore debug\/SKILL.md/u);
  assert.throws(() => validateTargets(active.replace('| `handoff` |', '| `missing-skill` |'), catalog),
    /restore missing-skill\/SKILL.md/u);
  assert.throws(() => validateTargets(active.replace('| `handoff` |', '| `debug` |') + '\n`handoff`', catalog),
    /restore the actual route to handoff/u);
  assert.throws(() => validateTargets(active.replace('| `handoff` |', '| handoff |'), catalog), /literal skill names/u);
  assert.throws(() => validateTargets(active.replace(/^\| 3 \|.*\n/mu, ''), catalog), /all ten routes/u);
  assert.throws(() => validateTargets(active.replace('## 路由', '## changed'), catalog), /routing section/u);
  assert.throws(() => validateTargets(active.replace(/^\| 3 \|[^|]+/mu, '| 3 | '), catalog), /route condition/u);
  assert.throws(() => validateTargets(active.replace('| `handoff` |', '| extra | `handoff` |'), catalog), /columns/u);
  assert.throws(() => validateTargets(active.replace('用户点名的 skill', '`debug`'), catalog), /explicit invocation/u);
  assert.throws(() => validateTargets(active.replace('| — |', '| `debug` |'), catalog), /manual-only filtering/u);
  assert.throws(() => validateTargets(active.replace('匹配且可自动调用的 skill', '`scope`'), catalog), /manual-only filtering/u);
  const swapped = active.replace('| `implement`、`implement-multi-sessions` |', '| `swap` |')
    .replace('| `debug` |', '| `implement`、`implement-multi-sessions` |').replace('| `swap` |', '| `debug` |');
  assert.throws(() => validatePriority(swapped), /restore routing priority/u);
  validateTargets(active, catalog);
  validatePriority(active);
});

test('manual-only checks reject actual sibling routes and whitespace invocation regressions', () => {
  for (const [name, metadata] of catalog) {
    if (!isManual(metadata)) continue;
    assert.throws(() => validateManualRoutes(active.replace('| `handoff` |', `| \`${name}\` |`), catalog),
      /remove automatic route/u);
    for (const verb of ['调用', '用']) {
      for (const gap of ['', ' ', '\t']) {
        assert.throws(() => validateManualRoutes(`${active}\n${verb}${gap}\`${name}\``, catalog),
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
    assert.throws(() => validateManualRoutes(active.replace('| `handoff` |', '| `fixture` |'), fixtureCatalog),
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

test('guardrail checks reject metadata, title, stop block, and invocation marker loss', () => {
  const violations = [
    active.replace('name: auto-using-skills', 'name: changed'),
    active.replace('Routes bugs to debug', 'Routes bugs to scope'),
    active.replace('# auto-using-skills', '# changed'),
    active.replace('</SUBAGENT-STOP>', ''),
    active.replace('subagent 跳过', 'subagent 执行'),
    ...['disable-model-invocation: true', 'allow_implicit_invocation: false', 'agents/openai.yaml',
      '$skill-name', '/skill-name'].map((token) => active.replace(token, 'removed')),
  ];
  for (const violation of violations) assert.throws(() => validateGuardrails(violation));
  validateGuardrails(active);
});

test('all checks accept LF and CRLF with real route metadata', () => {
  for (const text of [active.replace(/\r\n/gu, '\n'), active.replace(/\r?\n/gu, '\r\n')]) {
    validateTargets(text, catalog);
    validateManualRoutes(text, catalog);
    validatePriority(text);
    validateGuardrails(text);
  }
});
