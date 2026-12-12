import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { fixture, page } from './helpers.mjs';

const source = await readFile(new URL('../scripts/wiki-tool.mjs', import.meta.url), 'utf8');

test('CLI preserves commands, defaults, JSON shape and exit codes without child processes', async (t) => {
  const cases = [
    ['no command', [], 2],
    ['unknown command', ['unknown'], 2],
    ['missing root', ['scan', 'missing'], 2],
    ['file root', ['validate', 'asset.txt'], 2],
    ['scan default', ['scan'], 0],
    ['validate default', ['validate'], 0],
    ['scan empty', ['scan', 'empty'], 0],
    ['validate empty', ['validate', 'empty'], 0],
    ['validate bad', ['validate', 'bad'], 1],
  ];
  for (const [name, args, expectedCode] of cases) {
    await t.test(name, async (t) => {
      const root = await fixture(t, {
        'tool.mjs': source, 'docs/wiki/page.md': page,
        'bad/page.md': '# Dummy\n', 'asset.txt': 'dummy', 'empty/.keep': '',
      });
      const previousArgv = process.argv;
      const previousCwd = process.cwd();
      const output = [];
      const errors = [];
      const exit = new Error('TEST_EXIT');
      let exitCode;
      t.mock.method(process, 'exit', (code) => { exitCode = code; throw exit; });
      t.mock.method(console, 'log', (line) => output.push(line));
      t.mock.method(console, 'error', (line) => errors.push(line));
      try {
        process.chdir(root);
        process.argv = [process.execPath, path.join(root, 'tool.mjs'), ...args];
        await assert.rejects(import(pathToFileURL(process.argv[1]).href), (err) => err === exit);
      } finally {
        process.argv = previousArgv;
        process.chdir(previousCwd);
      }
      assert.equal(exitCode, expectedCode);
      if (expectedCode === 2) {
        assert.equal(output.length, 0);
        assert.equal(errors.length, 1);
        assert.match(errors[0], name.includes('command') ? /^Usage:/u : /^Wiki directory not found:/u);
      } else {
        assert.equal(errors.length, 0);
        assert.equal(output.length, 1);
        const result = JSON.parse(output[0]);
        assert.equal(result.root, args[1] ?? 'docs/wiki');
        if (args[0] === 'scan') {
          assert.deepEqual(Object.keys(result).sort(), ['count', 'pages', 'root']);
          assert.equal(result.count, name.includes('empty') ? 0 : 1);
          if (result.count) assert.deepEqual(result.pages[0], {
            path: 'page.md', summary: '虚构主题。', firstLine: '> 摘要：虚构主题。',
          });
        } else {
          assert.deepEqual(Object.keys(result).sort(), ['dirCount', 'errors', 'fileCount', 'ok', 'root']);
          assert.equal(result.ok, expectedCode === 0);
          assert.equal(result.fileCount, name.includes('empty') ? 0 : 1);
          assert.equal(result.dirCount, 0);
          assert.equal(result.errors.length, expectedCode === 0 ? 0 : 1);
        }
      }
    });
  }
});
