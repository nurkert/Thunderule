/**
 * Renders the mocked UI in headless Firefox and saves one screenshot per
 * view, in light and dark. Used for the README and for design reviews.
 *
 *   node scripts/shots.mjs <outdir> [--dark] [--width=1440] [--height=900] [--lang=de]
 */
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './marionette.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outdir = resolve(args.find((arg) => !arg.startsWith('--')) ?? 'screenshots');
const option = (name, fallback) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const dark = args.includes('--dark');
const lang = option('lang', 'de');
const suffix = dark ? '-dark' : '';

spawnSync(process.execPath, ['scripts/build.mjs', '--dev'], { cwd: root, stdio: 'ignore' });
await mkdir(outdir, { recursive: true });

const page = await launch({
  width: Number(option('width', 1440)),
  height: Number(option('height', 900)),
  dark,
});
const base = `file://${join(root, 'dist-dev/ui/index.html')}`;
const open = async (view, query = 'fresh') => {
  await page.goto('about:blank');
  await page.goto(`${base}?${query}&lang=${lang}#/${view}`);
  await page.waitFor(
    'return !!document.querySelector(".page") && !document.querySelector(".page--loading");'
  );
};
const shot = async (name) => {
  await page.sleep(350);
  await page.screenshot(join(outdir, `${name}${suffix}.png`));
  console.log(`  ${name}${suffix}.png`);
};

try {
  await open('rules');
  await shot('rules');

  await open('cleanup');
  await page.waitFor('return !!document.querySelector(".clean-list");');
  await shot('cleanup');
  await page.click('.clean-row__actions .btn');
  await page.waitFor('return !!document.querySelector(".clean-detail .msg");');
  await shot('cleanup-group');

  await open('selection', 'fresh&selection');
  await page.waitFor('return document.querySelectorAll(".cand").length > 0;');
  await page.click('.cand__toggle');
  await page.waitFor('return !!document.querySelector(".sel__foot .sentence");');
  await shot('selection');

  await open('rules');
  await page.clickText('.rule__name', 'Jira');
  await page.waitFor('return !!document.querySelector(".preview .msg");');
  await shot('editor');

  await open('log');
  await page.sleep(600);
  await shot('log');

  await open('settings');
  await page.sleep(400);
  await shot('settings');
} finally {
  await page.close();
}
