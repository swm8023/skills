import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/resolve-repo.mjs', import.meta.url));
const spawnOptions = { encoding: 'utf8', windowsHide: true };

function fixture(t) {
  const source = mkdtempSync(path.join(tmpdir(), 'pubwiki-local-checkout-'));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', source, ...args], spawnOptions);
  git('init', '--quiet');
  return {
    remote: (name, url) => git('config', `remote.${name}.url`, url),
    resolve: (...args) => spawnSync(process.execPath, [script, '--source', source, ...args], spawnOptions),
  };
}

test('resolves Git remote names independently of the checkout name', (t) => {
  const repo = fixture(t);
  const urls = [
    'git@example.invalid:owner/WheelMaker.git',
    'git@[2001:db8::1]:owner/WheelMaker.git',
    'https://fixture-user:fixture-token@example.invalid/owner/WheelMaker.git/?mode=clone#fragment',
    'ssh://git@example.invalid:2222/owner/WheelMaker.git',
    'file:///C:/remote/WheelMaker.git',
    'C:\\remote\\WheelMaker.git',
    '../remote/WheelMaker.git',
    'WheelMaker.git',
  ];
  for (const url of urls) {
    repo.remote('origin', url);
    const result = repo.resolve();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'WheelMaker\n');
    assert.equal(result.stderr, '');
  }

  repo.remote('upstream', 'https://example.invalid/owner/Index%20Notes.git');
  const result = repo.resolve('--remote', 'upstream');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Index Notes\n');
});

test('fails closed for missing remotes and unusable names without disclosing URLs', (t) => {
  const repo = fixture(t);
  let result = repo.resolve();
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /configured Git remote/u);

  for (const name of ['.', '%2e%2e', '.internal.git', 'assets.git', 'CON.git', 'bad%2fname.git', 'bad%00name.git', 'name%20.git']) {
    repo.remote('origin', `https://fixture-user:fixture-token@example.invalid/owner/${name}`);
    result = repo.resolve();
    assert.notEqual(result.status, 0, name);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /public Wiki directory name/u);
    assert.doesNotMatch(result.stderr, /fixture-user|fixture-token|example\.invalid/u);
  }

  repo.remote('origin', 'https://example.invalid/owner/Index.git');
  result = repo.resolve('--remote', 'absent');
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /configured Git remote/u);
});
