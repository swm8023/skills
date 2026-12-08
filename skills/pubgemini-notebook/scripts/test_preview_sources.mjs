import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {PreviewError, previewSources} from './preview_sources.mjs';

const option = (command, name) => command[command.indexOf(name) + 1];
const wikiPage = {id: 'wiki-start', wikiPath: 'Guides/start.html', url: '/wiki/Guides/start.html'};

async function snapshot(command, values) {
  const output = option(command, '--output-dir');
  await mkdir(output);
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
}

test('previews one batch of Wiki, standalone Markdown, untouched PDF and public URL', async () => {
  const publishedLink = 'https://example.com/wiki/Guides/start.html?wikiRevision=revision';
  const commands = [];
  const values = await previewSources({
    wheelmaker: 'wheelmaker-fixture', notebook: 'notebooks/test',
    approvalSessionId: 'current-session',
    wikiPages: [publishedLink], files: ['draft.md', 'original.pdf'],
    urls: ['https://docs.example.com/guide#anchor', 'https://DOCS.example.com.:443/guide#other'],
  }, async command => {
    commands.push(command);
    if (command.includes('wiki')) {
      if (command.includes('list')) return {revision: 'revision', documents: [wikiPage]};
      assert.equal(option(command, '--wiki-page'), publishedLink);
      assert.equal(option(command, '--revision'), 'revision');
      await snapshot(command, {...wikiPage, revision: 'revision', body: [{tag: 'p', children: [{text: 'Projected Wiki.'}]}]});
      return {...wikiPage, revision: 'revision'};
    }
    if (command.includes('document')) {
      const selected = option(command, '--file');
      if (selected.endsWith('.md')) {
        await snapshot(command, {key: 'file:markdown', originalMarkdown: 'original.md'});
      } else {
        await snapshot(command, {kind: 'file', key: 'file:pdf', title: 'Original PDF', originalFile: 'original.pdf'});
      }
      return {};
    }
    assert.ok(command.includes('preview'));
    assert.equal(option(command, '--approval-session-id'), 'current-session');
    const filename = option(command, '--manifest');
    const manifest = JSON.parse(await readFile(filename, 'utf8'));
    assert.equal(manifest.revision, 'revision');
    assert.deepEqual(manifest.sources.map(row => row.type), ['Markdown', 'Markdown', 'PDF', 'HTTPS URL']);
    const content = await Promise.all(manifest.sources.slice(0, 3).map(row =>
      readFile(path.join(path.dirname(filename), row.file), 'utf8')));
    assert.match(content[0], /Projected Wiki/);
    assert.equal(content[1], '# Unchanged\n\nOriginal *spelling*.\n');
    assert.equal(content[2], '%PDF-1.4\nfixture bytes');
    assert.equal(manifest.sources[3].url, 'https://docs.example.com/guide');
    return {planId: 'preview', approved: false};
  });
  assert.deepEqual(values, {planId: 'preview', approved: false});
  assert.ok(commands.every(command => !command.includes('publish')));
  assert.equal(commands.length, 5);
});

test('rejects a Wiki revision change before preparing sources', async () => {
  await assert.rejects(previewSources({
    wheelmaker: 'wheelmaker-fixture', wikiDirectory: 'Guides', notebook: 'notebooks/test',
  }, async command => {
    assert.ok(command.includes('list'));
    return command.includes('--page-token') ?
      {revision: 'updated', documents: []} :
      {revision: 'original', documents: [wikiPage], nextPageToken: 'page-2'};
  }), error => error instanceof PreviewError && error.code === 'stale_revision');
});

test('directory sync submits an empty manifest to check removed Wiki sources', async () => {
  const result = await previewSources({
    wheelmaker: 'wheelmaker-fixture', wikiDirectory: 'Guides', notebook: 'notebooks/test', sync: true,
  }, async command => {
    if (command.includes('list')) return {revision: 'revision', documents: []};
    assert.ok(command.includes('--sync'));
    const manifest = JSON.parse(await readFile(option(command, '--manifest'), 'utf8'));
    assert.deepEqual(manifest, {version: 1, revision: 'revision', directory: 'Guides', sources: []});
    return {planId: 'empty'};
  });
  assert.equal(result.planId, 'empty');
});
