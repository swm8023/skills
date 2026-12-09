import { execFile } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';

const git = promisify(execFile);
const usage = 'Usage: node resolve-repo.mjs --source <directory> [--remote <name>]';
const invalidName = 'The Git remote does not identify a public Wiki directory name.';

function repositoryName(remoteUrl) {
  if (!remoteUrl || /\p{Cc}/u.test(remoteUrl) || /^[a-z][\w+.-]*::/iu.test(remoteUrl)) {
    throw new Error(invalidName);
  }

  let remotePath = remoteUrl;
  let isUrl = false;
  if (!/^[a-z]:[/\\]/iu.test(remoteUrl)) {
    const urlPath = /^[a-z][\w+.-]*:\/\/[^/?#]*(\/[^?#]*)?/iu.exec(remoteUrl);
    if (urlPath) {
      // Keep the raw path so URL parsing cannot collapse a terminal dot segment.
      new URL(remoteUrl);
      remotePath = urlPath[1] ?? '';
      isUrl = true;
    } else {
      const scpPath = /^(?:[^@/\\:]+@)?(?:\[[^\]]+\]|[^/\\:]+):(.+)$/u.exec(remoteUrl);
      remotePath = scpPath?.[1] ?? remoteUrl;
    }
  }

  const segment = remotePath.replace(/[/\\]+$/u, '').split(/[/\\]/u).at(-1);
  const name = (isUrl ? decodeURIComponent(segment) : segment).replace(/\.git$/iu, '');
  if (!name || /^[.]|[. ]$|[<>:"/\\|?*\p{Cc}]/u.test(name) || /^assets$/iu.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/iu.test(name)) {
    throw new Error(invalidName);
  }
  return name;
}

async function main() {
  let options;
  try {
    options = parseArgs({ options: {
      source: { type: 'string' },
      remote: { type: 'string', default: 'origin' },
    } }).values;
  } catch {
    throw new Error(usage);
  }
  if (!options.source?.trim() || !options.remote?.trim()) throw new Error(usage);

  let url;
  try {
    const { stdout } = await git('git', ['-C', options.source, 'remote', 'get-url', '--', options.remote], { windowsHide: true });
    url = stdout.replace(/\r?\n$/u, '');
  } catch {
    throw new Error('Cannot read a configured Git remote. Configure origin or pass an existing --remote.');
  }

  try {
    console.log(repositoryName(url));
  } catch {
    throw new Error(invalidName);
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
