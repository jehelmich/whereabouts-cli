// Packs the project as npm would publish it, installs that package into an empty folder and
// runs the installed command. Needs the network and takes a while, so it only runs when
// INSTALL_TEST is set, as it is in CI.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const windows = process.platform === 'win32';
const npm = (args, cwd) => execFileSync(windows ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', shell: windows, env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } });

test('the packed package installs and its command runs', { skip: !process.env.INSTALL_TEST && 'set INSTALL_TEST=1 to run' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whereabouts-install-'));
  try {
    const tarball = npm(['pack', '--pack-destination', dir], root).trim().split('\n').pop();
    const listed = execFileSync('tar', ['-tzf', path.join(dir, tarball)], { encoding: 'utf8' });
    assert.doesNotMatch(listed, /package\/(test|node_modules|\.github)\//); // only what a user needs
    assert.match(listed, /package\/src\/cli\.js/);
    assert.match(listed, /package\/docs\/plan-guide\.md/); // the guide travels with the tool

    const prefix = path.join(dir, 'prefix');
    npm(['install', '--global', '--prefix', prefix, path.join(dir, tarball)], dir);
    const bin = windows ? path.join(prefix, 'whereabouts.cmd') : path.join(prefix, 'bin', 'whereabouts');
    const run = (...args) => spawnSync(bin, args, { encoding: 'utf8', shell: windows });

    assert.equal(run('--help').status, 0);
    const schema = run('schema');
    assert.equal(schema.status, 0);
    assert.equal(JSON.parse(schema.stdout).title, 'whereabouts plan');
    const guide = run('guide');
    assert.equal(guide.status, 0);
    assert.match(guide.stdout, /^# Writing a plan/);
    const bad = run('apply', '[{"action":"nope"}]'); // rejected on its shape alone, or for want of a login; either way no crash
    assert.ok([2, 3].includes(bad.status), `exit ${bad.status}: ${bad.stderr}`);
    assert.equal(JSON.parse(bad.stdout).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
