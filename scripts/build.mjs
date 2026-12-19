/**
 * Builds the add-on into dist/ and optionally packages it as an .xpi.
 *
 *   node scripts/build.mjs               build into dist/
 *   node scripts/build.mjs --watch       rebuild on change
 *   node scripts/build.mjs --package     also write web-ext-artifacts/thunderule-<version>.xpi
 *   node scripts/build.mjs --self-hosted with --package: add the update URL for installs from GitHub
 *                                        releases and write updates.json next to the .xpi
 *   node scripts/build.mjs --selftest    build the integration-test variant into dist-test/
 *   node scripts/build.mjs --dev         build dist-dev/ with a mocked Thunderbird, for a normal browser
 *
 * The output is deliberately not minified: Thunderbird add-on reviewers and
 * security-minded users should be able to read exactly what ships.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { createZip } from './zip.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const selftest = args.has('--selftest');
const watch = args.has('--watch');
const dev = args.has('--dev');
const selfHosted = args.has('--self-hosted');
const RELEASES = 'https://github.com/nurkert/Thunderule/releases';
const outdir = join(root, selftest ? 'dist-test' : dev ? 'dist-dev' : 'dist');

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listFiles(path)));
    } else if (entry.isFile()) {
      out.push(path);
    }
  }
  return out;
}

async function copyStatic() {
  for (const dir of ['_locales', 'experiment', 'icons']) {
    await cp(join(root, 'src', dir), join(outdir, dir), { recursive: true });
  }
  await mkdir(join(outdir, 'ui'), { recursive: true });
  const html = await readFile(join(root, 'src/ui/index.html'), 'utf8');
  await writeFile(
    join(outdir, 'ui/index.html'),
    selftest
      ? // The probe reports from inside the page to the self-test.
        html.replace('</body>', '  <script type="module" src="probe.js"></script>\n  </body>')
      : dev
        ? // Classic scripts, so the page also works when opened from the file system.
          html.replace(
            '<script type="module" src="app.js"></script>',
            '<script src="../mock.js"></script>\n    <script src="app.js"></script>'
          )
        : html
  );

  const manifest = JSON.parse(await readFile(join(root, 'src/manifest.json'), 'utf8'));
  manifest.version = pkg.version;
  if (selfHosted) {
    // Lets Thunderbird update installs that came from a GitHub release.
    // Builds for addons.thunderbird.net must not carry an update URL.
    manifest.browser_specific_settings.gecko.update_url = `${RELEASES}/latest/download/updates.json`;
  }
  if (selftest) {
    // The self-test needs to create folders and import fixture messages.
    manifest.permissions.push('messagesImport');
    manifest.background.scripts.push('selftest.js');
  }
  await writeFile(join(outdir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

function buildOptions() {
  const entryPoints = {
    background: join(root, 'src/background/index.ts'),
    'ui/app': join(root, 'src/ui/main.tsx'),
  };
  if (selftest) {
    entryPoints.selftest = join(root, 'test/integration/selftest.ts');
    entryPoints['ui/probe'] = join(root, 'test/integration/ui-probe.ts');
  }
  if (dev) {
    entryPoints.mock = join(root, 'dev/mock.ts');
  }
  return {
    entryPoints,
    outdir,
    bundle: true,
    format: dev ? 'iife' : 'esm',
    target: 'firefox140',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    legalComments: 'inline',
    charset: 'utf8',
    logLevel: 'info',
    define: { __VERSION__: JSON.stringify(pkg.version) },
  };
}

async function packageXpi() {
  const files = [];
  for (const path of await listFiles(outdir)) {
    files.push({
      name: relative(outdir, path).split('\\').join('/'),
      data: await readFile(path),
    });
  }
  const zip = createZip(files);
  const artifacts = join(root, 'web-ext-artifacts');
  await mkdir(artifacts, { recursive: true });
  const name = `thunderule-${pkg.version}${selftest ? '-selftest' : ''}.xpi`;
  const target = join(artifacts, name);
  await writeFile(target, zip);
  const digest = createHash('sha256').update(zip).digest('hex');
  if (!selftest) {
    await writeFile(`${target}.sha256`, `${digest}  ${name}\n`);
  }
  if (selfHosted) {
    const manifest = JSON.parse(await readFile(join(outdir, 'manifest.json'), 'utf8'));
    const { id, strict_min_version: minVersion } = manifest.browser_specific_settings.gecko;
    const updates = {
      addons: {
        [id]: {
          updates: [
            {
              version: pkg.version,
              update_link: `${RELEASES}/download/v${pkg.version}/${name}`,
              update_hash: `sha256:${digest}`,
              applications: { gecko: { strict_min_version: minVersion } },
            },
          ],
        },
      },
    };
    await writeFile(join(artifacts, 'updates.json'), JSON.stringify(updates, null, 2) + '\n');
  }
  console.log(`packaged ${relative(root, target)} (${zip.length} bytes, sha256 ${digest})`);
  return target;
}

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

if (watch) {
  const context = await esbuild.context({
    ...buildOptions(),
    plugins: [
      {
        name: 'copy-static',
        setup(build) {
          build.onEnd(() => copyStatic());
        },
      },
    ],
  });
  await context.watch();
  console.log('watching for changes…');
} else {
  await esbuild.build(buildOptions());
  await copyStatic();
  if (args.has('--package') || selftest) {
    await packageXpi();
  }
}
