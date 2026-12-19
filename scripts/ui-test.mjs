/**
 * Builds the dev bundle (the real UI against the mocked Thunderbird) and runs
 * the browser tests in test/ui/ one file after the other. Needs Firefox on the
 * PATH or in FIREFOX_BIN. The exit code is that of the test run.
 *
 *   node scripts/ui-test.mjs [--test-name-pattern=<regex>]
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const build = spawnSync(process.execPath, ['scripts/build.mjs', '--dev'], {
  cwd: root,
  stdio: 'inherit',
});
if (build.status !== 0) {
  console.error('The dev build failed.');
  process.exit(build.status ?? 1);
}

const files = readdirSync(join(root, 'test/ui'))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join('test/ui', name));

const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=1', '--test-timeout=60000', ...process.argv.slice(2), ...files],
  { cwd: root, stdio: 'inherit', env: { ...process.env, THUNDERULE_UI_BUILT: '1' } }
);
process.exit(result.status ?? 1);
