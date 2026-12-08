import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';

import { findBrowser, prepareDocument } from './prepare_document.mjs';

const fixturePNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12NgYGBgAAAABAABJzQnCgAAAABJRU5ErkJggg==',
  'base64',
);
const fixtureSVG = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="28"><rect width="48" height="28" fill="#cc8800"/></svg>';
const remoteImage = 'https://example.com/image.png';

const text = (value) => ({ text: value });
const element = (tag, children = [], attrs = undefined) => ({ tag, children, attrs });

async function fixture(context, snapshot, files = {}) {
  const temporary = await mkdtemp(join(tmpdir(), 'pubgemini-render-test-'));
  context.after(() => rm(temporary, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const input = join(temporary, 'input');
  const output = join(temporary, 'output');
  await mkdir(join(input, 'assets'), { recursive: true });
  await mkdir(output);
  const base = {
    version: 1,
    kind: 'markdown',
    id: 'ownership',
    wikiPath: 'Rust Study/Ownership.html',
    title: 'Rust 所有权',
    description: 'Moves and borrows',
    body: [element('p', [text('Ownership')])],
    hasLocalImages: false,
    assets: [],
  };
  await writeFile(join(input, 'snapshot.json'), JSON.stringify({ ...base, ...snapshot }));
  await Promise.all(Object.entries(files).map(([path, value]) => writeFile(join(input, path), value)));
  return { input, output };
}

test('retains original local Markdown bytes without a browser', async (context) => {
  const original = Buffer.from('\ufeff# 原文\r\n\r\n[^1]: footnote\r\n');
  const { input, output } = await fixture(context, {
    id: undefined,
    wikiPath: undefined,
    key: 'local:readme',
    originalMarkdown: 'original.md',
  }, { 'original.md': original });
  const source = await prepareDocument(input, output, { browser: '<unavailable>' });
  assert.equal(source.key, 'local:readme');
  assert.equal(source.type, 'Markdown');
  assert.equal(source.mimeType, 'text/markdown');
  assert.equal(source.wikiPath, undefined);
  assert.deepEqual(await readFile(join(output, source.file)), original);
});

test('renders a Wiki Markdown snapshot with a remote image preserved as a link', async (context) => {
  const { input, output } = await fixture(context, {
    body: [
      element('h2', [text('Borrowing')]),
      element('p', [text('External figure: '), element('a', [text('Ownership image')], { href: remoteImage })]),
      element('pre', [element('code', [text('fn main() {\n  let answer = 42;\n}')], { class: 'language-rust' })]),
      element('table', [
        element('thead', [element('tr', [element('th', [text('Term')]), element('th', [text('Use')])])]),
        element('tbody', [element('tr', [element('td', [text('Move')]), element('td', [text('x | y')])])]),
      ]),
    ],
  });
  const source = await prepareDocument(input, output, { browser: '<unavailable>' });
  const content = await readFile(join(output, source.file), 'utf8');
  assert.equal(source.key, 'wiki:ownership');
  assert.equal(source.wikiPath, 'Rust Study/Ownership.html');
  assert.equal(source.type, 'Markdown');
  assert.equal(source.digest, undefined);
  assert.match(content, /^# Rust 所有权\n/);
  assert.ok(content.includes('## Borrowing'));
  assert.ok(content.includes(`[Ownership image](<${remoteImage}>)`));
  assert.ok(content.includes('```rust\nfn main() {\n  let answer = 42;\n}\n```'));
  assert.ok(content.includes('| Term | Use |\n| --- | --- |\n| Move | x \\| y |'));
  assert.ok(!content.includes('!['));
});

test('uses the structured body for local Markdown containing a remote image', async (context) => {
  const { input, output } = await fixture(context, {
    id: undefined,
    wikiPath: undefined,
    key: 'local:readme',
    originalMarkdown: 'original.md',
    remoteImages: true,
    body: [element('h1', [text('Example')]), element('p', [element('a', [text('Remote diagram')], { href: remoteImage })])],
  }, { 'original.md': `# Example\n\n![Remote diagram](${remoteImage})\n` });
  const source = await prepareDocument(input, output, { browser: '<unavailable>' });
  assert.equal(source.type, 'Markdown');
  assert.equal(await readFile(join(output, source.file), 'utf8'), `# Example\n\n[Remote diagram](<${remoteImage}>)\n`);
  assert.deepEqual(await prepareDocument(input, output, { browser: '<unavailable>' }), source);
});

test('rejects a manifest that points outside its assets directory', async (context) => {
  const { input, output } = await fixture(context, { assets: [{ path: 'assets/../private.svg', name: 'private.svg' }] });
  await assert.rejects(prepareDocument(input, output), /asset path/);
});

test('does not downgrade static HTML or a missing local Markdown image to Markdown', async (context) => {
  for (const snapshot of [
    { kind: 'html' },
    { hasLocalImages: true, warnings: [{ displayName: 'Figure', type: 'Omitted image', description: 'Image not found.' }] },
  ]) {
    const { input, output } = await fixture(context, snapshot);
    await assert.rejects(prepareDocument(input, output, { browser: '<unavailable>' }), /browser.*unavailable/i);
  }
});

test('renders selectable text, inline raster and SVG, and a clickable remote link in Edge or Chrome', async (context) => {
  let browser;
  try {
    browser = await findBrowser();
  } catch (error) {
    return context.skip(error.message);
  }
  const { input, output } = await fixture(context, {
    body: [
      element('p', [text('Selectable Rust text')]),
      element('figure', [
        element('img', [], { src: 'assets/graph.svg', alt: 'Ownership graph' }),
        element('figcaption', [text('Figure 1.')]),
      ]),
      element('img', [], { src: 'assets/figure.png', alt: 'Raster figure' }),
      element('p', [element('a', [text('External image')], { href: remoteImage })]),
    ],
    hasLocalImages: true,
    assets: [
      { path: 'assets/graph.svg', name: 'graph.svg' },
      { path: 'assets/figure.png', name: 'figure.png' },
    ],
  }, { 'assets/graph.svg': fixtureSVG, 'assets/figure.png': fixturePNG });
  const source = await prepareDocument(input, output, { browser });
  const pdf = await readFile(join(output, source.file));
  assert.equal(source.type, 'PDF');
  assert.equal(source.mimeType, 'application/pdf');
  assert.match(source.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(source.dependencies.filter((row) => row.type === 'Embedded image').length, 2);
  const rendered = pdf.toString('latin1');
  assert.ok(rendered.startsWith('%PDF-'));
  assert.ok(rendered.trimEnd().endsWith('%%EOF'));
  assert.ok(rendered.includes('/ToUnicode'));
  assert.ok(rendered.includes('/Subtype /Image'));
  assert.ok(rendered.includes(`/URI (${remoteImage})`));
  const streams = Array.from(rendered.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g), (match) => {
    try {
      return inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
    } catch {
      return match[1];
    }
  });
  assert.match(streams.join('\n'), /0?\.8\d* 0?\.533\d* 0(?:\.0+)? rg/);
});
