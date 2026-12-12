import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
export const page = '> 摘要：虚构主题。\n\n# Dummy\n\n虚构内容。\n';

export async function fixture(t, files = {}) {
  const root = await mkdtemp(path.join(testsRoot, '.tmp-wiki-'));
  t.after(async () => {
    assert.equal(path.dirname(root), testsRoot);
    assert.ok(path.basename(root).startsWith('.tmp-wiki-'));
    await rm(root, { recursive: true, force: true });
  });
  for (const [rel, content] of Object.entries(files)) {
    const target = path.resolve(root, rel);
    assert.ok(target.startsWith(`${root}${path.sep}`));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}
