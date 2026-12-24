import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {PreviewError, prepareManifest} from './preview_sources.mjs';

const wikiPage = {id: 'wiki-start', wikiPath: 'Guides/start.html', url: '/wiki/Guides/start.html'};

async function makeSnapshot(root, name, values) {
  const output = path.join(root, name);
  await mkdir(output, {recursive: true});
  if (values.originalFile) {
    await writeFile(path.join(output, values.originalFile), '%PDF-1.4\nfixture bytes');
  }
  if (values.originalMarkdown) {
    await writeFile(path.join(output, values.originalMarkdown), '# Unchanged\n\nOriginal *spelling*.\n');
  }
  await writeFile(path.join(output, 'snapshot.json'), JSON.stringify({
    version: 1, title: 'Document', kind: 'markdown', body: [],
    assets: [], hasLocalImages: false, ...values,
  }));
  return output;
}

test('prepares one manifest from Wiki, standalone Markdown, untouched PDF snapshots and public URLs', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pubgemini-test-'));
  try {
    const wikiSnap = await makeSnapshot(scratch, 'wiki', {
      ...wikiPage, revision: 'rev-1', body: [{tag: 'p', children: [{text: 'Projected Wiki.'}]}],
    });
    const mdSnap = await makeSnapshot(scratch, 'md', {
      key: 'file:markdown', originalMarkdown: 'original.md',
    });
    const pdfSnap = await makeSnapshot(scratch, 'pdf', {
      kind: 'file', key: 'file:pdf', title: 'Original PDF', originalFile: 'original.pdf',
    });

    const outDir = path.join(scratch, 'prepared');
    const result = await prepareManifest({
      snapshotDirs: [wikiSnap, mdSnap, pdfSnap],
      urls: ['https://docs.example.com/guide#anchor', 'https://DOCS.example.com.:443/guide#other'],
      wikiDirectory: 'Guides',
      revision: 'rev-1',
      outputDir: outDir,
    });

    assert.equal(result.manifest, path.join(outDir, 'publication.json'));
    assert.equal(result.revision, 'rev-1');
    assert.equal(result.directory, 'Guides');
    assert.equal(result.count, 4);

    const manifest = JSON.parse(await readFile(result.manifest, 'utf8'));
    assert.equal(manifest.revision, 'rev-1');
    assert.equal(manifest.directory, 'Guides');
    assert.deepEqual(manifest.sources.map(row => row.type), ['Markdown', 'Markdown', 'PDF', 'HTTPS URL']);
    const content = await Promise.all(manifest.sources.slice(0, 3).map(row =>
      readFile(path.join(outDir, row.file), 'utf8')));
    assert.match(content[0], /Projected Wiki/);
    assert.equal(content[1], '# Unchanged\n\nOriginal *spelling*.\n');
    assert.equal(content[2], '%PDF-1.4\nfixture bytes');
    assert.equal(manifest.sources[3].url, 'https://docs.example.com/guide');
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
});

test('rejects mismatched Wiki revisions across snapshots', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pubgemini-test-'));
  try {
    const snapA = await makeSnapshot(scratch, 'a', {...wikiPage, revision: 'rev-a', body: [{tag: 'p', children: [{text: 'Page A.'}]}]});
    const snapB = await makeSnapshot(scratch, 'b', {id: 'wiki-two', wikiPath: 'Guides/two.html', revision: 'rev-b', body: [{tag: 'p', children: [{text: 'Page B.'}]}]});
    await assert.rejects(
      prepareManifest({snapshotDirs: [snapA, snapB]}),
      error => error instanceof PreviewError && error.code === 'stale_revision',
    );
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
});

test('directory sync writes an empty manifest to check removed Wiki sources', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pubgemini-test-'));
  try {
    const outDir = path.join(scratch, 'sync-empty');
    const result = await prepareManifest({
      wikiDirectory: 'Guides',
      revision: 'rev-sync',
      sync: true,
      outputDir: outDir,
    });
    const manifest = JSON.parse(await readFile(result.manifest, 'utf8'));
    assert.deepEqual(manifest, {version: 1, revision: 'rev-sync', directory: 'Guides', sources: []});
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
});
