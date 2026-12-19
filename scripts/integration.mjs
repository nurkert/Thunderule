/**
 * Runs the integration self-test inside a real, headless Thunderbird.
 *
 *   node scripts/integration.mjs [--keep] [--verbose]
 *
 * Environment:
 *   THUNDERBIRD_BIN   path to the Thunderbird executable (default: "thunderbird")
 *   SELFTEST_TIMEOUT  seconds to wait before giving up (default: 180)
 *
 * The script builds the test variant of the add-on, creates a throw-away
 * profile with a "Local Folders" account, side-loads the add-on and collects
 * the check results the self-test prints to the console.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const verbose = args.has('--verbose');
const keep = args.has('--keep');
const binary = process.env.THUNDERBIRD_BIN || 'thunderbird';
const timeoutMs = Number(process.env.SELFTEST_TIMEOUT || 180) * 1000;
const PREFIX = 'THUNDERULE-SELFTEST ';

const PREFS = {
  // Side-loaded, unsigned add-on in the profile.
  'extensions.autoDisableScopes': 0,
  'extensions.enabledScopes': 5,
  'xpinstall.signatures.required': false,
  'extensions.update.enabled': false,
  'extensions.getAddons.cache.enabled': false,
  // Console output of extension pages goes to stdout.
  'devtools.console.stdout.content': true,
  'devtools.console.stdout.chrome': true,
  'browser.dom.window.dump.enabled': true,
  // A quiet, offline-safe first start.
  'mail.provider.suppress_dialog_on_startup': true,
  'mail.spotlight.firstRunDone': true,
  'mail.winsearch.firstRunDone': true,
  'mail.shell.checkDefaultClient': false,
  'mailnews.start_page.enabled': false,
  'mailnews.start_page_override.mstone': 'ignore',
  'app.update.enabled': false,
  'app.update.auto': false,
  'app.normandy.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.enabled': false,
  'toolkit.telemetry.unified': false,
  'browser.shell.checkDefaultBrowser': false,
  'calendar.timezone.local': 'Europe/Berlin',
  'intl.locale.requested': 'en-US',
  // A "Local Folders" account, so there is somewhere to put filters and mail.
  'mail.accountmanager.accounts': 'account1',
  'mail.accountmanager.localfoldersserver': 'server1',
  'mail.account.account1.server': 'server1',
  'mail.server.server1.type': 'none',
  'mail.server.server1.hostname': 'Local Folders',
  'mail.server.server1.userName': 'nobody',
  'mail.server.server1.name': 'Local Folders',
  'mail.server.server1.directory-rel': '[ProfD]Mail/Local Folders',
};

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(' ')} failed`);
  }
}

run(process.execPath, ['scripts/build.mjs', '--selftest']);

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(join(root, 'dist-test/manifest.json'), 'utf8'));
const addonId = manifest.browser_specific_settings.gecko.id;
const xpi = join(root, 'web-ext-artifacts', `thunderule-${pkg.version}-selftest.xpi`);

const profile = await mkdtemp(join(tmpdir(), 'thunderule-profile-'));
await mkdir(join(profile, 'extensions'), { recursive: true });
await mkdir(join(profile, 'Mail', 'Local Folders'), { recursive: true });
await cp(xpi, join(profile, 'extensions', `${addonId}.xpi`));
await writeFile(
  join(profile, 'user.js'),
  Object.entries(PREFS)
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
    .join('\n') + '\n'
);

const version = spawnSync(binary, ['--version'], { encoding: 'utf8' });
console.log(
  `Thunderbird: ${(version.stdout || version.stderr || 'unknown').trim().split('\n').pop()}`
);
console.log(`Profile:     ${profile}`);

const child = spawn(binary, ['--headless', '-no-remote', '-profile', profile], {
  env: { ...process.env, MOZ_HEADLESS: '1', MOZ_CRASHREPORTER_DISABLE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const results = [];
let summary = null;
let buffer = '';
const tail = [];

function onData(chunk) {
  buffer += chunk.toString('utf8');
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    const at = line.indexOf(PREFIX);
    if (at < 0) {
      if (verbose) {
        console.log(`  | ${line}`);
      }
      tail.push(line);
      if (tail.length > 60) {
        tail.shift();
      }
      continue;
    }
    // The console may wrap the payload in quotes or append a source location.
    const text = line.slice(at + PREFIX.length);
    const end = text.lastIndexOf('}');
    let data;
    try {
      data = JSON.parse(text.slice(0, end + 1));
    } catch {
      try {
        data = JSON.parse(JSON.parse(`"${text.slice(0, end + 1)}"`));
      } catch {
        console.log(`  ? unparsable result line: ${line}`);
        continue;
      }
    }
    if (data.done) {
      summary = data;
      child.kill('SIGTERM');
    } else if (data.info) {
      if (verbose) {
        console.log(`  i ${JSON.stringify(data)}`);
      }
    } else {
      results.push(data);
      console.log(`  ${data.ok ? 'ok  ' : 'FAIL'} ${data.name}`);
      if (!data.ok) {
        console.log(`       ${JSON.stringify(data.detail)}`);
      }
    }
  }
}
child.stdout.on('data', onData);
child.stderr.on('data', onData);

const timer = setTimeout(() => {
  console.error(`Timed out after ${timeoutMs / 1000}s.`);
  child.kill('SIGKILL');
}, timeoutMs);

await new Promise((done) => child.on('exit', done));
clearTimeout(timer);

if (keep) {
  console.log(`Profile kept at ${profile}`);
} else {
  await rm(profile, { recursive: true, force: true });
}

if (!summary) {
  console.error('The self-test did not finish. Last output:');
  console.error(tail.join('\n'));
  process.exit(2);
}
console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
process.exit(summary.failed === 0 && results.length > 0 ? 0 : 1);
