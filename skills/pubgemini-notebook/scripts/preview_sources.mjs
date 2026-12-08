import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs, promisify} from 'node:util';
import {prepareDocument} from './prepare_document.mjs';

const execute = promisify(execFile);
const sourceLimit = 100;

export class PreviewError extends Error {
  constructor(message, code = 'preview_failed') {
    super(message);
    this.code = code;
  }
}

async function invokeCLI([program, ...args], timeout = 120_000) {
  let stdout;
  let failed = false;
  try {
    ({stdout} = await execute(program, args, {timeout, windowsHide: true, maxBuffer: 8 << 20}));
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (program === 'wheelmaker') {
        const executable = process.platform === 'win32' ? 'wheelmaker.exe' : 'wheelmaker';
        return invokeCLI([path.join(homedir(), '.wheelmaker', 'bin', executable), ...args], timeout);
      }
      throw new PreviewError('WheelMaker was not found. Pass its executable with --wheelmaker.', 'unavailable');
    }
    if (error.killed) throw new PreviewError('Preparing the publication timed out.', 'timeout');
    stdout = error.stdout;
    failed = true;
  }
  let response;
  try {
    response = JSON.parse(stdout);
  } catch {
    throw new PreviewError('A WheelMaker command returned no readable result.');
  }
  if (failed || response?.ok !== true || typeof response.data !== 'object' || response.data === null) {
    throw new PreviewError(response?.error?.message || 'A WheelMaker command failed.', response?.error?.code);
  }
  return response.data;
}

function publishedPath(value) {
  return decodeURIComponent(new URL(value, 'https://wiki.invalid/').pathname);
}

async function wikiCatalog(wiki, directory, invoke) {
  const command = [...wiki, '--action', 'list'];
  if (directory) command.push('--wiki-dir', directory);
  const entries = [];
  const cursors = new Set();
  let revision;
  let cursor;
  do {
    const page = await invoke(cursor ? [...command, '--page-token', cursor] : command, 60_000);
    if (typeof page.revision !== 'string' || !page.revision || !Array.isArray(page.documents)) {
      throw new PreviewError('The Hub did not return a published Wiki catalog.');
    }
    if (revision && revision !== page.revision) {
      throw new PreviewError('The published Wiki revision changed. Prepare a new preview.', 'stale_revision');
    }
    revision = page.revision;
    entries.push(...page.documents);
    cursor = page.nextPageToken;
    if (cursor && (typeof cursor !== 'string' || cursors.has(cursor))) {
      throw new PreviewError('The Hub returned an invalid Wiki page token.');
    }
    cursors.add(cursor);
  } while (cursor);
  return {revision, entries};
}

function selectWikiEntries(entries, selectors) {
  if (selectors.length === 0) return entries.map(entry => [entry.id, entry]);
  const selected = new Map();
  for (const selector of selectors) {
    const selectorPath = publishedPath(selector);
    const matches = entries.filter(entry => selector === entry.id ||
      selectorPath === publishedPath(entry.wikiPath) || selectorPath === publishedPath(entry.url));
    if (matches.length !== 1) {
      throw new PreviewError('The selected Wiki article was not found uniquely in the published revision.', 'invalid_argument');
    }
    selected.set(matches[0].id, [selector, matches[0]]);
  }
  return [...selected.values()];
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

async function prepareSnapshot(scratch, index, readSnapshot, browser) {
  const snapshotName = `snapshot-${index}`;
  const snapshotDirectory = path.join(scratch, snapshotName);
  const wikiEntry = await readSnapshot(snapshotDirectory);
  const snapshot = JSON.parse(await readFile(path.join(snapshotDirectory, 'snapshot.json'), 'utf8'));
  if (snapshot.version !== 1) throw new PreviewError('Unsupported document snapshot.');
  if (wikiEntry && (snapshot.id !== wikiEntry.id || snapshot.revision !== wikiEntry.revision ||
    snapshot.wikiPath !== wikiEntry.wikiPath)) {
    throw new PreviewError('The Wiki snapshot does not match the selected publication.');
  }
  if (snapshot.kind === 'file') {
    const filename = snapshot.originalFile;
    if (wikiEntry || !/^original\.[a-z0-9]{1,16}$/.test(filename) || !snapshot.key || !snapshot.title) {
      throw new PreviewError('The selected file snapshot is invalid.');
    }
    return {
      key: snapshot.key, displayName: snapshot.title, type: path.extname(filename).slice(1).toUpperCase(),
      ...(snapshot.description && {description: snapshot.description}),
      file: `${snapshotName}/${filename}`,
    };
  }
  const outputName = `source-${index}`;
  const outputDirectory = path.join(scratch, outputName);
  await mkdir(outputDirectory);
  const prepared = await prepareDocument(snapshotDirectory, outputDirectory, {browser});
  if (wikiEntry && (prepared.key !== `wiki:${wikiEntry.id}` || prepared.wikiPath !== wikiEntry.wikiPath)) {
    throw new PreviewError('The prepared article does not match the selected publication.');
  }
  if (!/^[a-z0-9-]+\.(md|pdf)$/.test(prepared.file)) {
    throw new PreviewError('The renderer returned an invalid source filename.');
  }
  return {...prepared, file: `${outputName}/${prepared.file}`};
}

export async function previewSources(options, invoke = invokeCLI) {
  const {wikiDirectory, notebook, newNotebook, sync, rememberTarget, hubDir, assetRoot, browser, approvalSessionId} = options;
  const wikiPages = [...new Set(options.wikiPages ?? [])];
  const files = [...new Set((options.files ?? []).map(filename => path.resolve(filename)))];
  const urls = [...new Map((options.urls ?? []).map(urlSource).map(row => [row.key, row])).values()];
  const directory = wikiDirectory || options.directoryContext;
  if (Boolean(notebook) === Boolean(newNotebook)) {
    throw new PreviewError('Choose exactly one of --notebook and --new-notebook.', 'invalid_argument');
  }
  if (wikiDirectory && wikiPages.length) {
    throw new PreviewError('Choose a Wiki directory or individual Wiki pages.', 'invalid_argument');
  }
  if (sync && (!wikiDirectory || !notebook || files.length || urls.length)) {
    throw new PreviewError('--sync requires only a Wiki directory and an existing notebook.', 'invalid_argument');
  }
  if (rememberTarget && !directory) throw new PreviewError('--remember-target requires a directory.', 'invalid_argument');
  if (assetRoot && !files.length) throw new PreviewError('--asset-root requires a local file.', 'invalid_argument');

  const cli = [options.wheelmaker || 'wheelmaker', 'cmd', ...(hubDir ? ['--dir', hubDir] : [])];
  const wiki = [...cli, '--command', 'wiki'];
  const catalog = wikiDirectory || wikiPages.length ? await wikiCatalog(wiki, wikiDirectory, invoke) : null;
  const articles = catalog ? selectWikiEntries(catalog.entries, wikiPages) : [];
  const sourceCount = articles.length + files.length + urls.length;
  if (!sourceCount && !sync) throw new PreviewError('Select at least one published article, file, or URL.', 'not_found');
  if (sourceCount > sourceLimit) throw new PreviewError('Select up to 100 sources for one publication.', 'invalid_argument');

  const scratch = await mkdtemp(path.join(tmpdir(), 'pubgemini-'));
  try {
    const sources = [];
    for (const [selector, entry] of articles) {
      sources.push(await prepareSnapshot(scratch, sources.length + 1, async output => {
        const result = await invoke([...wiki, '--action', 'read', '--wiki-page', selector, '--revision', catalog.revision,
          '--output-dir', output]);
        if (result.id !== entry.id || result.revision !== catalog.revision || result.wikiPath !== entry.wikiPath) {
          throw new PreviewError('The Wiki response does not match the selected publication.');
        }
        return {...entry, revision: catalog.revision};
      }, browser));
    }
    for (const filename of files) {
      sources.push(await prepareSnapshot(scratch, sources.length + 1, async output => {
        await invoke([...cli, '--command', 'document', '--action', 'read', '--file', filename, '--output-dir', output,
          ...(assetRoot ? ['--asset-root', path.resolve(assetRoot)] : [])]);
      }, browser));
    }
    sources.push(...urls);
    const manifest = {version: 1, sources};
    if (catalog) manifest.revision = catalog.revision;
    if (directory) manifest.directory = directory;
    const filename = path.join(scratch, 'publication.json');
    await writeFile(filename, JSON.stringify(manifest), {flag: 'wx', mode: 0o600});
    return await invoke([...cli, '--command', 'gemini-notebook', '--action', 'preview', '--manifest', filename,
      ...(sync ? ['--sync'] : []), ...(rememberTarget ? ['--remember-target'] : []),
      ...(approvalSessionId ? ['--approval-session-id', approvalSessionId] : []),
      ...(notebook ? ['--notebook', notebook] : ['--new-notebook', newNotebook])]);
  } finally {
    await rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}

const commands = {
  'wiki-dir': {type: 'string'},
  'wiki-page': {type: 'string', multiple: true},
  file: {type: 'string', multiple: true},
  url: {type: 'string', multiple: true},
  notebook: {type: 'string'},
  'new-notebook': {type: 'string'},
  'asset-root': {type: 'string'},
  'approval-session-id': {type: 'string'},
  'directory-context': {type: 'string'},
  dir: {type: 'string'},
  'hub-dir': {type: 'string'},
  sync: {type: 'boolean'},
  'remember-target': {type: 'boolean'},
  browser: {type: 'string'},
  wheelmaker: {type: 'string'},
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
      console.log(`Usage: node preview_sources.mjs [sources] (--notebook <id-or-link> | --new-notebook <title>) [options]

Sources:
  --wiki-dir <dir>              Published Wiki directory and descendants. Use . for the root.
  --wiki-page <id-or-link>      Published Wiki article. Repeat for multiple articles.
  --file <path>                Selected local file. Repeat for multiple files.
  --url <https-url>             Selected public webpage. Repeat for multiple URLs.

Options:
  --sync                       Check for removed sources in the selected Wiki directory.
  --directory-context <dir>    Associate individual sources with a Wiki directory.
  --remember-target            Save the directory binding after approval and publication.
  --approval-session-id <id>   WheelMaker conversation where the user will approve.
  --asset-root <path>          Selected root for local images. Defaults to the document's directory.
  --browser <exe>               Chrome or Edge for PDF output. Overrides WHEELMAKER_NOTEBOOK_PDF_BROWSER.
  --dir <hub-path>              Hub state directory.
  --wheelmaker <exe>            WheelMaker executable.
  --help                       Show this help.`);
      return;
    }
    if (options.dir && options['hub-dir']) throw new PreviewError('Choose --dir once.', 'invalid_argument');
    const data = await previewSources({
      wikiDirectory: options['wiki-dir'], wikiPages: options['wiki-page'], files: options.file, urls: options.url,
      notebook: options.notebook, newNotebook: options['new-notebook'], assetRoot: options['asset-root'],
      approvalSessionId: options['approval-session-id'],
      directoryContext: options['directory-context'], hubDir: options.dir || options['hub-dir'], sync: options.sync,
      rememberTarget: options['remember-target'], browser: options.browser, wheelmaker: options.wheelmaker,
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
