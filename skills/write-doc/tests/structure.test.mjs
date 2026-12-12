import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(await readFile(path.join(skillRoot, 'tests/baseline.json'), 'utf8'));
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex');
const authored = ['SKILL.md', ...['write-technical', 'write-zh', 'optimize-zh', 'review-doc'].map((name) => `references/${name}.md`)];

test('write-doc references its core guides, Mermaid index, and doc checker script', async () => {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  for (const rel of [
    'references/write-technical.md',
    'references/write-zh.md',
    'references/optimize-zh.md',
    'references/review-doc.md',
    'references/mermaid-diagrams/index.md',
    'scripts/check-doc.mjs',
  ]) {
    assert.ok(skill.includes(rel), `SKILL.md must reference ${rel}`);
    await access(path.join(skillRoot, rel));
  }
  await access(path.join(skillRoot, 'references/mermaid-diagrams/LICENSE'));
  await access(path.join(skillRoot, 'references/mermaid-diagrams/references/UPSTREAM.md'));
});

function markdownLinks(text) {
  return [...text.matchAll(/(?<!!)\[[^\]\n]+\]\(([^)]+)\)/gu)].map((match) => match[1]);
}

function verifyContracts(beforeFiles, afterFiles) {
  for (const rel of authored) {
    const before = beforeFiles[rel];
    const after = afterFiles.get(rel).toString('utf8');
    assert.equal(after.match(/^# .+$/mu)?.[0], before.title, `${rel}: title changed`);
    for (const target of before.links) {
      assert.ok(markdownLinks(after).includes(target), `${rel}: public link removed: ${target}`);
    }
    if (rel === 'SKILL.md') {
      const frontmatter = (text) => text.replaceAll('\r\n', '\n').match(/^---\n[\s\S]*?\n---/u)?.[0];
      assert.equal(frontmatter(after), before.frontmatter);
    }
  }
  assert.equal(hash(afterFiles.get('agents/openai.yaml').toString('utf8').replaceAll('\r\n', '\n')), beforeFiles.metadata);
}

function verifyLinks(files) {
  for (const rel of authored) {
    const text = files.get(rel).toString('utf8');
    for (const target of markdownLinks(text)) {
      if (/^https?:/u.test(target)) continue;
      const [file, fragment] = target.split('#');
      const resolved = path.resolve(skillRoot, path.dirname(rel), file || path.basename(rel));
      assert.ok(!path.relative(skillRoot, resolved).startsWith('..'), `${rel}: escaped package`);
      const key = path.relative(skillRoot, resolved).split(path.sep).join('/');
      assert.ok(files.has(key), `${rel}: missing local target ${target}`);
      const destination = files.get(key).toString('utf8');
      if (fragment) {
        const anchors = [...destination.matchAll(/^#{1,6} (.+)$/gmu)].map((match) => match[1].toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/gu, '-'));
        assert.ok(anchors.includes(decodeURIComponent(fragment)), `${rel}: missing anchor ${target}`);
      }
    }
  }
}

async function fileList(root, relative = '') {
  const result = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) result.push(...await fileList(root, child));
    else result.push(child);
  }
  return result.sort();
}

function verifyVendor(beforeFiles, afterFiles) {
  const prefix = 'references/mermaid-diagrams';
  const vendorFiles = (files) => [...files.keys()].filter((name) => name.startsWith(`${prefix}/`)).sort();
  assert.deepEqual(vendorFiles(afterFiles), Object.keys(beforeFiles.vendor).filter((key) => key !== 'LICENSE').sort());
  for (const rel of ['LICENSE', ...vendorFiles(afterFiles)]) {
    assert.equal(hash(rel === 'LICENSE' ? afterFiles.get(rel).toString('utf8').replaceAll('\r\n', '\n') : afterFiles.get(rel)), beforeFiles.vendor[rel], `${rel}: bytes changed`);
  }
}

async function snapshot(root) {
  return new Map(await Promise.all((await fileList(root)).map(async (rel) => [rel.split(path.sep).join('/'), await readFile(path.join(root, rel))])));
}

const draftFiles = await snapshot(skillRoot);

test('authored guides retain titles, public source links, and invocation metadata', () => {
  verifyContracts(baseline, draftFiles);
});

test('all authored local links and fragments resolve within the package', () => {
  verifyLinks(draftFiles);
});

test('third-party Mermaid bundle and licenses remain byte-identical', () => {
  verifyVendor(baseline, draftFiles);
});

test('package checks reject real contract, link, and vendor mutations then pass originals', () => {
  const edited = (rel, from, to) => {
    const files = new Map(draftFiles);
    const original = files.get(rel).toString('utf8');
    assert.ok(original.includes(from), `probe target missing: ${rel}`);
    files.set(rel, Buffer.from(original.replace(from, to)));
    return files;
  };
  for (const [rel, from, to] of [
    ['SKILL.md', '# write-doc', '# other'],
    ['SKILL.md', 'name: write-doc', 'name: other'],
    ['SKILL.md', '(references/write-zh.md)', '(references/missing.md)'],
    ['agents/openai.yaml', 'allow_implicit_invocation: false', 'allow_implicit_invocation: true'],
  ]) assert.throws(() => verifyContracts(baseline, edited(rel, from, to)), assert.AssertionError);
  for (const [rel, from, to] of [
    ['SKILL.md', '(references/write-zh.md)', '(references/missing.md)'],
    ['references/write-zh.md', '#机械核对)', '#不存在)'],
  ]) assert.throws(() => verifyLinks(edited(rel, from, to)), assert.AssertionError);
  const changedVendor = new Map(draftFiles);
  changedVendor.set('references/mermaid-diagrams/LICENSE', Buffer.from('changed license'));
  assert.throws(() => verifyVendor(baseline, changedVendor), assert.AssertionError);
  changedVendor.delete('references/mermaid-diagrams/index.md');
  assert.throws(() => verifyVendor(baseline, changedVendor), assert.AssertionError);
  verifyContracts(baseline, draftFiles);
  verifyLinks(draftFiles);
  verifyVendor(baseline, draftFiles);
});
