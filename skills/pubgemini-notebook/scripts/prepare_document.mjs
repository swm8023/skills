import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdtemp, open, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const MIB = 1024 * 1024;
const DOCUMENT_LIMIT = 32 * MIB;
const IMAGE_LIMIT = 8 * MIB;
const DEPENDENCY_LIMIT = 600;
const BROWSER_ENV = 'WHEELMAKER_NOTEBOOK_PDF_BROWSER';
const ASSET_PATH = /^assets\/[\p{L}\p{N}._-]+\.(?:png|jpe?g|gif|webp|svg)$/iu;
const TAGS = new Set(`
  a abbr address article aside b blockquote br caption cite code dd del details div dl dt em figcaption figure
  h1 h2 h3 h4 h5 h6 hr i img kbd li main mark ol p pre q s samp section small span strong sub summary sup
  table tbody td tfoot th thead tr u ul var
`.trim().split(/\s+/));
const HIDDEN_TAGS = new Set(['head', 'script', 'style', 'template', 'iframe', 'svg', 'object', 'noscript']);
const MARKDOWN_BLOCKS = new Set([
  'p', 'div', 'article', 'section', 'address', 'aside', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'details', 'summary', 'caption',
]);
const MARKDOWN_MARKERS = { b: '**', strong: '**', i: '*', em: '*', s: '~~', del: '~~' };
const HTML_ATTRIBUTES = { ol: ['start'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] };
const PRINT_CSS = `
@page { margin: 17mm; }
body { color: #202124; font: 11pt/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; break-after: avoid; }
pre { white-space: pre-wrap; padding: .6em; background: #f3f4f6; }
code { font-family: ui-monospace, monospace; }
img { max-width: 100%; max-height: 225mm; object-fit: contain; }
figure { margin: .8em 0; break-inside: avoid; }
figcaption { color: #4b5563; font-size: .92em; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #b9bec4; padding: .25em .45em; vertical-align: top; }
tr { break-inside: avoid; }
`;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function readRegularFile(filename, limit) {
  const entry = await lstat(filename);
  if (!entry.isFile() || entry.size > limit) {
    throw new Error('A snapshot file is unavailable or exceeds its size limit.');
  }
  const handle = await open(filename, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > limit) {
      throw new Error('A snapshot file is unavailable or exceeds its size limit.');
    }
    const buffer = Buffer.allocUnsafe(opened.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== opened.size) {
      throw new Error('A snapshot file changed while it was being read.');
    }
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function normalizeNodes(nodes, depth = 0) {
  if (!Array.isArray(nodes) || depth > 128) {
    throw new Error('The document snapshot has invalid or excessively nested content.');
  }
  return nodes.map((node) => {
    if (node && typeof node.text === 'string') return { text: node.text };
    if (!node || typeof node.tag !== 'string') {
      throw new Error('The document snapshot contains an invalid body node.');
    }
    const attrs = Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([, value]) => typeof value === 'string'));
    return { tag: node.tag, attrs, children: normalizeNodes(node.children ?? [], depth + 1) };
  });
}

function validateDocument(snapshot) {
  if (!snapshot || snapshot.version !== 1 || !['markdown', 'html'].includes(snapshot.kind) ||
      typeof snapshot.hasLocalImages !== 'boolean' || typeof snapshot.title !== 'string' || !snapshot.title.trim() ||
      !Array.isArray(snapshot.assets) || (snapshot.warnings !== undefined && !Array.isArray(snapshot.warnings))) {
    throw new Error('The document snapshot is missing required metadata.');
  }
  const key = (typeof snapshot.id === 'string' && snapshot.id) ? `wiki:${snapshot.id}` : snapshot.key;
  if (typeof key !== 'string' || !key || (snapshot.id && (typeof snapshot.wikiPath !== 'string' || !snapshot.wikiPath))) {
    throw new Error('The document snapshot is missing its source identity.');
  }
  if (snapshot.originalMarkdown !== undefined && snapshot.originalMarkdown !== 'original.md') {
    throw new Error('The document snapshot has an invalid original Markdown path.');
  }
  const assets = new Map();
  for (const asset of snapshot.assets) {
    if (!asset || typeof asset.path !== 'string' || typeof asset.name !== 'string' || !ASSET_PATH.test(asset.path) ||
        assets.has(asset.path)) {
      throw new Error('The document snapshot has an invalid or duplicate asset path.');
    }
    assets.set(asset.path, asset.name);
  }
  return { ...snapshot, key, assets, body: normalizeNodes(snapshot.body) };
}

function dependency(displayName, description, type) {
  return { displayName: Array.from(displayName.trim()).slice(0, 500).join('') || type, description, type };
}

function dependencyList(warnings) {
  const rows = [];
  const seen = new Set();
  function add(name, description, type) {
    if (rows.length >= DEPENDENCY_LIMIT) return;
    const row = dependency(name, description, type);
    const key = JSON.stringify(row);
    if (seen.has(key)) return;
    seen.add(key);
    if (rows.length === DEPENDENCY_LIMIT - 1) {
      rows.push(dependency('Additional dependencies', 'The remaining image and link details are not listed.', 'Dependency summary'));
      return;
    }
    rows.push(row);
  }
  for (const row of warnings ?? []) {
    if (row && ['displayName', 'description', 'type'].every((name) => typeof row[name] === 'string')) {
      add(row.displayName, row.description, row.type);
    }
  }
  return { rows, add };
}

function imageMedia(bytes, assetPath) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  // Only a Go-validated, stripped SVG from the private snapshot reaches this point.
  if (extname(assetPath).toLowerCase() === '.svg' && /^\s*<svg[\s>]/u.test(bytes.toString('utf8', 0, 64))) return 'image/svg+xml';
  throw new Error('The snapshot image does not use a supported PNG, JPEG, GIF, WebP, or static SVG format.');
}

async function embedImages(document, input, dependencies) {
  const inline = new Map();
  const images = join(input, 'assets');
  const hasAssets = (await lstat(images).catch(() => null))?.isDirectory();
  let bytesUsed = 0;

  async function visit(nodes) {
    for (const node of nodes) {
      if (HIDDEN_TAGS.has(node.tag)) continue;
      if (node.tag !== 'img') {
        if (node.children?.length) await visit(node.children);
        continue;
      }
      const source = node.attrs.src;
      const filename = document.assets.get(source);
      const label = node.attrs.alt || filename || 'Image';
      if (!filename || !hasAssets) {
        dependencies.add(label, 'The image is unavailable in the document snapshot.', 'Omitted image');
        continue;
      }
      let uri = inline.get(source);
      if (!uri) {
        try {
          const raw = await readRegularFile(join(input, source), IMAGE_LIMIT);
          uri = `data:${imageMedia(raw, source)};base64,${raw.toString('base64')}`;
        } catch {
          dependencies.add(label, 'The published image could not be verified and read.', 'Omitted image');
          continue;
        }
      }
      if (bytesUsed + uri.length > 56 * MIB) {
        dependencies.add(label, 'The image exceeds the remaining offline PDF image budget.', 'Omitted image');
        continue;
      }
      inline.set(source, uri);
      bytesUsed += uri.length;
      node.embeddedImage = uri;
      dependencies.add(label, 'Embedded at its original location in the PDF.', 'Embedded image');
    }
  }

  await visit(document.body);
}

function safeLink(value) {
  if (typeof value !== 'string' || !value || /[<>'"\s\\\u0000-\u001f]/u.test(value)) return '';
  if (/^#[\p{L}\p{N}._:-]+$/u.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function plainText(node) {
  return node.text ?? node.children.map(plainText).join('');
}

function markdownText(value) {
  return value.replace(/[\t\n\r\f ]+/g, ' ').replace(/[\\`*_{}\[\]<>]/g, '\\$&');
}

function markdownCode(node) {
  const content = plainText(node);
  const longest = (content.match(/`+/g) ?? []).reduce((size, run) => Math.max(size, run.length), 0);
  if (node.tag === 'pre') {
    const code = node.children.find((child) => child.tag === 'code');
    const language = /^language-([A-Za-z0-9][A-Za-z0-9_+.-]{0,63})$/.exec(code?.attrs.class ?? '')?.[1] ?? '';
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return `\n${fence}${language}\n${content.replace(/\n+$/u, '')}\n${fence}\n`;
  }
  const fence = '`'.repeat(longest + 1);
  const padding = /^`|`$/u.test(content) ? ' ' : '';
  return `${fence}${padding}${content}${padding}${fence}`;
}

function markdownList(node) {
  const start = /^-?\d{1,9}$/u.test(node.attrs.start) ? Number(node.attrs.start) : 1;
  const rows = node.children.filter((child) => child.tag === 'li').map((child, index) => {
    const marker = node.tag === 'ul' ? '- ' : `${start + index}. `;
    const line = markdown(child).trim().replace(/\n/g, `\n${' '.repeat(marker.length)}`);
    return `${marker}${line}`;
  });
  return `\n${rows.join('\n')}\n`;
}

function markdownTable(node) {
  const rows = node.children.flatMap((child) => child.tag === 'tr' ? [child] : child.children ?? [])
    .filter((child) => child.tag === 'tr')
    .map((row) => row.children.filter((child) => child.tag === 'td' || child.tag === 'th')
      .map((cell) => markdown(cell).trim().replace(/\|/g, '\\|').replace(/\n\s*/g, ' ')));
  if (!rows.length || !rows[0].length) return '';
  rows.splice(1, 0, rows[0].map(() => '---'));
  return `\n${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`;
}

function markdown(node) {
  if (node.text !== undefined) return markdownText(node.text);
  const { tag, attrs, children } = node;
  if (HIDDEN_TAGS.has(tag)) return '';
  if (tag === 'pre' || tag === 'code') return markdownCode(node);
  if (tag === 'ul' || tag === 'ol') return markdownList(node);
  if (tag === 'table') return markdownTable(node);
  const content = children.map(markdown).join('');
  const trimmed = content.trim();
  if (/^h[1-6]$/u.test(tag)) return `\n${'#'.repeat(Number(tag[1]))} ${trimmed}\n`;
  const marker = Object.hasOwn(MARKDOWN_MARKERS, tag) && MARKDOWN_MARKERS[tag];
  if (marker && trimmed) return content.replace(trimmed, `${marker}${trimmed}${marker}`);
  if (tag === 'a') {
    const link = safeLink(attrs.href);
    return link ? `[${trimmed || markdownText(link)}](<${link}>)` : content;
  }
  if (tag === 'blockquote') return `\n${trimmed.split('\n').map((line) => `> ${line}`).join('\n')}\n`;
  if (tag === 'br') return '  \n';
  if (tag === 'hr') return '\n---\n';
  if (tag === 'img') return markdownText(attrs.alt || 'Image');
  return MARKDOWN_BLOCKS.has(tag) ? `\n${trimmed}\n` : content;
}

function escapeHTML(value) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' })[character]);
}

function printableHTML(node) {
  if (node.text !== undefined) return escapeHTML(node.text);
  const { tag, attrs, children } = node;
  if (HIDDEN_TAGS.has(tag)) return '';
  if (tag === 'img') {
    const label = escapeHTML(attrs.alt || 'Image');
    return node.embeddedImage ? `<img src="${node.embeddedImage}" alt="${label}">` : `[Image unavailable: ${label}]`;
  }
  const content = children.map(printableHTML).join('');
  if (!TAGS.has(tag)) return content;
  if (tag === 'br' || tag === 'hr') return `<${tag}>`;
  if (tag === 'a') {
    const link = safeLink(attrs.href);
    return link ? `<a href="${escapeHTML(link)}">${content || escapeHTML(link)}</a>` : content;
  }
  const fields = Object.hasOwn(HTML_ATTRIBUTES, tag) ? HTML_ATTRIBUTES[tag] : [];
  let attributes = fields.filter((name) => /^-?\d{1,9}$/u.test(attrs[name]))
    .map((name) => ` ${name}="${attrs[name]}"`).join('');
  if (tag === 'details') attributes = ' open';
  return `<${tag}${attributes}>${content}</${tag}>`;
}

async function isExecutable(candidate) {
  try {
    await access(candidate, constants.X_OK);
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

export async function findBrowser(configured = process.env[BROWSER_ENV]) {
  if (configured) {
    const path = /^~[\\/]/u.test(configured) ? join(homedir(), configured.slice(2)) : resolve(configured);
    if (await isExecutable(path)) return path;
    throw new Error(`The browser configured for ${BROWSER_ENV} is unavailable.`);
  }
  const windows = process.platform === 'win32';
  const names = ['msedge', 'microsoft-edge', 'google-chrome', 'chromium', 'chromium-browser'];
  if (windows) names.push('chrome');
  const platformPaths = ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA']
    .map((variable) => process.env[variable]).filter(Boolean)
    .flatMap((base) => [join(base, 'Microsoft/Edge/Application/msedge.exe'), join(base, 'Google/Chrome/Application/chrome.exe')]);
  if (process.platform === 'darwin') {
    platformPaths.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  }
  const searchPaths = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
    .flatMap((path) => names.map((name) => join(path, windows ? `${name}.exe` : name)));
  for (const path of [...platformPaths, ...searchPaths]) {
    if (await isExecutable(path)) return path;
  }
  throw new Error(`No Chromium browser was found. Set ${BROWSER_ENV} to the installed Edge, Chrome, or Chromium executable.`);
}

async function renderPDF(body, title, output, override) {
  const browser = await findBrowser(override);
  const scratch = await mkdtemp(join(output, 'render-'));
  try {
    const printable = join(scratch, 'article.html');
    const pdf = join(scratch, 'article.pdf');
    const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    await writeFile(printable, `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escapeHTML(title)}</title><style>${PRINT_CSS}</style></head><body><h1>${escapeHTML(title)}</h1>${body}</body></html>`, { flag: 'wx' });
    let exitError;
    try {
      await runFile(browser, [
        '--headless', '--no-first-run', '--disable-background-networking', '--disable-gpu', '--disable-extensions',
        '--disable-component-update', '--disable-sync', '--no-pdf-header-footer', '--proxy-server=http://127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND', `--user-data-dir=${join(scratch, 'profile')}`,
        `--print-to-pdf=${pdf}`, pathToFileURL(printable).href,
      ], { windowsHide: true, timeout: 75_000 });
    } catch (error) {
      if (error.killed) throw new Error('The browser timed out while printing the document PDF.');
      // Some Chromium builds report a process error after a successful print.
      exitError = error;
    }
    const data = await readRegularFile(pdf, DOCUMENT_LIMIT).catch(() => {
      throw new Error('The browser did not create a document PDF within the 32 MiB upload limit.', { cause: exitError });
    });
    if (data.toString('ascii', 0, 5) !== '%PDF-' || !data.subarray(-32).toString('ascii').trimEnd().endsWith('%%EOF')) {
      throw new Error('The browser created an invalid document PDF.');
    }
    return data;
  } finally {
    await rm(scratch, { force: true, recursive: true, maxRetries: 6, retryDelay: 100 });
  }
}

export async function prepareDocument(snapshotDir, outputDir, { browser } = {}) {
  const input = await realpath(snapshotDir);
  const output = await realpath(outputDir);
  const snapshot = await readRegularFile(join(input, 'snapshot.json'), 32 * MIB);
  const document = validateDocument(JSON.parse(snapshot.toString('utf8')));
  const dependencies = dependencyList(document.warnings);
  const asPDF = document.kind === 'html' || document.hasLocalImages;
  let content;
  let digest;
  if (asPDF) {
    await embedImages(document, input, dependencies);
    const body = document.body.map(printableHTML).join('');
    digest = `sha256:${sha256(`wiki-pdf-v1\0${document.title}\0${body}`)}`;
    content = await renderPDF(body, document.title, output, browser);
  } else if (document.originalMarkdown && !document.remoteImages) {
    content = await readRegularFile(join(input, document.originalMarkdown), DOCUMENT_LIMIT);
    new TextDecoder('utf-8', { fatal: true }).decode(content);
  } else {
    const body = document.body.map(markdown).join('').trim();
    if (!body) throw new Error('The document has no exportable static content.');
    const heading = document.id ? `# ${markdownText(document.title)}\n\n` : '';
    content = Buffer.from(`${heading}${body}\n`);
  }
  if (!content.length || content.length > DOCUMENT_LIMIT) {
    throw new Error('The prepared source must be nonempty and within the 32 MiB upload limit.');
  }
  const file = `source-${sha256(content).slice(0, 24)}.${asPDF ? 'pdf' : 'md'}`;
  const destination = join(output, file);
  try {
    await writeFile(destination, content, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST' || !(await readRegularFile(destination, DOCUMENT_LIMIT)).equals(content)) throw error;
  }
  return {
    key: document.key,
    ...(document.wikiPath && { wikiPath: document.wikiPath }),
    displayName: document.title,
    description: document.description || '',
    type: asPDF ? 'PDF' : 'Markdown',
    mimeType: asPDF ? 'application/pdf' : 'text/markdown',
    file,
    dependencies: dependencies.rows,
    ...(digest && { digest }),
  };
}
