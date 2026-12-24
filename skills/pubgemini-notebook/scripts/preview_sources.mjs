import {createHash} from 'node:crypto';
import {copyFile, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {prepareDocument} from './prepare_document.mjs';

const sourceLimit = 100;

export class PreviewError extends Error {
  constructor(message, code = 'preview_failed') {
    super(message);
    this.code = code;
  }
}

function urlSource(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PreviewError('Select a public HTTPS URL.', 'invalid_argument');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new PreviewError('Select a public HTTPS URL.', 'invalid_argument');
  }
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  url.hash = '';
  url.searchParams.sort();
  const canonical = url.href;
  const id = createHash('sha256').update(canonical).digest('hex');
  return {key: `url:sha256:${id}`, displayName: url.hostname, type: 'HTTPS URL', url: canonical};
}

async function prepareSnapshot(outputRoot, index, snapshotDirectory, expectedRevision, browser) {
  const snapshotPath = path.join(snapshotDirectory, 'snapshot.json');
  let snapshot;
  try {
    snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
  } catch {
    throw new PreviewError(`Could not read document snapshot at ${snapshotDirectory}.`, 'invalid_argument');
  }
  if (snapshot?.version !== 1) throw new PreviewError('Unsupported document snapshot.');

  const isWiki = typeof snapshot.revision === 'string' && snapshot.revision !== '';
  if (isWiki && expectedRevision && snapshot.revision !== expectedRevision) {
    throw new PreviewError('The published Wiki revision changed. Prepare a new preview.', 'stale_revision');
  }

  if (snapshot.kind === 'file') {
    const filename = snapshot.originalFile;
    if (isWiki || !/^original\.[a-z0-9]{1,16}$/.test(filename) || !snapshot.key || !snapshot.title) {
      throw new PreviewError('The selected file snapshot is invalid.');
    }
    const folderName = `file-${index}`;
    const folderPath = path.join(outputRoot, folderName);
    await mkdir(folderPath);
    await copyFile(path.join(snapshotDirectory, filename), path.join(folderPath, filename));
    return {
      source: {
        key: snapshot.key,
        displayName: snapshot.title,
        type: path.extname(filename).slice(1).toUpperCase(),
        ...(snapshot.description && {description: snapshot.description}),
        file: `${folderName}/${filename}`,
      },
      revision: '',
    };
  }

  const outputName = `source-${index}`;
  const outputDirectory = path.join(outputRoot, outputName);
  await mkdir(outputDirectory);
  const prepared = await prepareDocument(snapshotDirectory, outputDirectory, {browser});
  if (isWiki && (prepared.key !== `wiki:${snapshot.id}` || prepared.wikiPath !== snapshot.wikiPath)) {
    throw new PreviewError('The prepared article does not match the selected publication.');
  }
  if (!/^[a-z0-9-]+\.(md|pdf)$/.test(prepared.file)) {
    throw new PreviewError('The renderer returned an invalid source filename.');
  }
  return {
    source: {...prepared, file: `${outputName}/${prepared.file}`},
    revision: isWiki ? snapshot.revision : '',
  };
}

export async function prepareManifest(options) {
  const {wikiDirectory, sync, browser} = options;
  const snapshotDirs = [...new Set((options.snapshotDirs ?? []).map(dir => path.resolve(dir)))];
  const urls = [...new Map((options.urls ?? []).map(urlSource).map(row => [row.key, row])).values()];
  const requestedRevision = typeof options.revision === 'string' ? options.revision.trim() : '';

  if (sync && (!wikiDirectory || !requestedRevision || urls.length > 0)) {
    throw new PreviewError('--sync requires --wiki-dir and --revision without --url inputs.', 'invalid_argument');
  }
  const sourceCount = snapshotDirs.length + urls.length;
  if (!sourceCount && !sync) {
    throw new PreviewError('Provide at least one --snapshot-dir or --url.', 'not_found');
  }
  if (sourceCount > sourceLimit) {
    throw new PreviewError('Select up to 100 sources for one publication.', 'invalid_argument');
  }

  // Pre-validate snapshot JSON headers and Wiki revision consistency before rendering.
  let effectiveRevision = requestedRevision;
  for (const snapshotDir of snapshotDirs) {
    let meta;
    try {
      meta = JSON.parse(await readFile(path.join(snapshotDir, 'snapshot.json'), 'utf8'));
    } catch {
      throw new PreviewError(`Could not read document snapshot at ${snapshotDir}.`, 'invalid_argument');
    }
    if (meta?.version !== 1) throw new PreviewError('Unsupported document snapshot.');
    if (typeof meta.revision === 'string' && meta.revision !== '') {
      if (effectiveRevision && effectiveRevision !== meta.revision) {
        throw new PreviewError('The published Wiki revision changed. Prepare a new preview.', 'stale_revision');
      }
      effectiveRevision = meta.revision;
    }
  }

  let outputRoot;
  let createdRoot = false;
  if (options.outputDir) {
    outputRoot = path.resolve(options.outputDir);
    await mkdir(outputRoot, {recursive: false});
    createdRoot = true;
  } else {
    outputRoot = await mkdtemp(path.join(tmpdir(), 'pubgemini-'));
    createdRoot = true;
  }

  try {
    const sources = [];
    for (const snapshotDir of snapshotDirs) {
      const prepared = await prepareSnapshot(outputRoot, sources.length + 1, snapshotDir, effectiveRevision, browser);
      sources.push(prepared.source);
    }
    sources.push(...urls);
    const manifest = {version: 1, sources};
    if (effectiveRevision) manifest.revision = effectiveRevision;
    if (wikiDirectory) manifest.directory = wikiDirectory;
    const manifestPath = path.join(outputRoot, 'publication.json');
    await writeFile(manifestPath, JSON.stringify(manifest), {flag: 'wx', mode: 0o600});
    return {
      manifest: manifestPath,
      outputDir: outputRoot,
      count: sources.length,
      ...(effectiveRevision && {revision: effectiveRevision}),
      ...(wikiDirectory && {directory: wikiDirectory}),
    };
  } catch (error) {
    if (createdRoot) {
      await rm(outputRoot, {recursive: true, force: true, maxRetries: 3});
    }
    throw error;
  }
}

const commands = {
  'snapshot-dir': {type: 'string', multiple: true},
  url: {type: 'string', multiple: true},
  'wiki-dir': {type: 'string'},
  revision: {type: 'string'},
  sync: {type: 'boolean'},
  'output-dir': {type: 'string'},
  browser: {type: 'string'},
  help: {type: 'boolean'},
};

async function main() {
  try {
    let options;
    try {
      ({values: options} = parseArgs({options: commands}));
    } catch (error) {
      throw new PreviewError(error.message, 'invalid_argument');
    }
    if (options.help) {
      console.log(`Usage: node preview_sources.mjs [sources] [options]

Sources (pre-fetched via the wheelmaker MCP wiki.read / notebook.read_document tools):
  --snapshot-dir <path>    Snapshot directory returned by wiki.read or notebook.read_document. Repeat for multiple snapshots.
  --url <https-url>        Selected public HTTPS webpage. Repeat for multiple URLs.

Options:
  --wiki-dir <dir>         Published Wiki directory context (e.g. Architecture or .).
  --revision <id>          Published Wiki revision returned by wiki.list / wiki.read.
  --sync                   Allow an empty manifest with --wiki-dir and --revision to check removed Wiki sources.
  --output-dir <path>      New directory for prepared source files and publication.json (default: unique temp dir).
  --browser <exe>          Chrome or Edge for PDF output. Overrides WHEELMAKER_NOTEBOOK_PDF_BROWSER.
  --help                   Show this help.`);
      return;
    }
    const data = await prepareManifest({
      snapshotDirs: options['snapshot-dir'],
      urls: options.url,
      wikiDirectory: options['wiki-dir'],
      revision: options.revision,
      sync: options.sync,
      outputDir: options['output-dir'],
      browser: options.browser,
    });
    console.log(JSON.stringify({ok: true, data}));
  } catch (error) {
    const detail = error instanceof PreviewError ?
      {code: error.code, message: error.message} : {code: 'preview_failed', message: error.message};
    console.log(JSON.stringify({ok: false, error: detail}));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
