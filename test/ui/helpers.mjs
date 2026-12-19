/**
 * Shared setup for the UI tests: builds the dev bundle once per run, starts
 * one headless Firefox per test file and offers small helpers on top of the
 * Marionette client. A failing test saves a screenshot to test/ui/failures/
 * and the path is part of the error message.
 */
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Key, launch } from '../../scripts/marionette.mjs';

export { Key };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const failures = join(root, 'test/ui/failures');
const bundle = join(root, 'dist-dev/ui/index.html');

let built = false;
function ensureBuild() {
  // scripts/ui-test.mjs builds once and sets this variable for all files.
  if (built || process.env.THUNDERULE_UI_BUILT === '1') {
    return;
  }
  const result = spawnSync(process.execPath, ['scripts/build.mjs', '--dev'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`Dev build failed:\n${result.stdout}\n${result.stderr}`);
  }
  built = true;
}

/** Starts a browser for the current test file; it is closed after the last test. */
export async function startUi() {
  ensureBuild();
  await mkdir(failures, { recursive: true });
  const page = await launch({ width: 1440, height: 900 });
  after(() => page.close());

  const ui = {
    page,
    current: '',

    /** Opens a view on a fresh mocked Thunderbird and waits until the app has loaded. */
    async open(view, query = '') {
      ui.current = `${view}${query ? `?${query}` : ''}`;
      await page.goto('about:blank');
      // German is the default; a `lang=` in the query replaces it.
      const lang = /(^|&)lang=/.test(query) ? '' : '&lang=de';
      const extra = query ? `&${query}` : '';
      await page.goto(`file://${bundle}?fresh${lang}${extra}#/${view}`);
      await page.waitFor(
        'return !!document.querySelector(".page") && !document.querySelector(".page--loading");'
      );
    },

    /** Runs a function body in the page and returns its value. */
    run: (body, args = []) => page.evaluate(body, args),

    /** Waits for a condition; a timeout names what was awaited. */
    async until(label, body, args = [], timeout = 10_000) {
      try {
        return await page.waitFor(body, { args, timeout });
      } catch {
        throw new Error(`Timed out waiting for: ${label}`);
      }
    },

    /** The trimmed innerText of every element matching the selector. */
    texts: (selector) =>
      page.evaluate(
        'return [...document.querySelectorAll(arguments[0])].map(e => e.innerText.trim());',
        [selector]
      ),

    /** The trimmed innerText of the first match, or null. */
    async text(selector) {
      return page.evaluate(
        'const e = document.querySelector(arguments[0]); return e ? e.innerText.trim() : null;',
        [selector]
      );
    },

    count: (selector) =>
      page.evaluate('return document.querySelectorAll(arguments[0]).length;', [selector]),

    exists: (selector) =>
      page.evaluate('return !!document.querySelector(arguments[0]);', [selector]),

    /** Whether an element containing the text exists. */
    hasText: (selector, text) =>
      page.evaluate(
        'return [...document.querySelectorAll(arguments[0])].some(e => e.innerText.includes(arguments[1]));',
        [selector, text]
      ),

    /** Waits for an element containing the text to appear. */
    untilText: (selector, text, timeout) =>
      ui.until(
        `"${text}" in ${selector}`,
        'return [...document.querySelectorAll(arguments[0])].some(e => e.innerText.includes(arguments[1]));',
        [selector, text],
        timeout
      ),

    /** Clicks the first match containing the text (waits for it to exist). */
    async clickText(selector, text) {
      await ui.untilText(selector, text);
      await page.clickText(selector, text);
    },

    /** Clicks a plain selector (waits for it to exist). */
    async click(selector) {
      await ui.until(`${selector} exists`, 'return !!document.querySelector(arguments[0]);', [
        selector,
      ]);
      await page.evaluate(
        'const e = document.querySelector(arguments[0]); e.scrollIntoView({ block: "center" }); e.click();',
        [selector]
      );
    },

    /** Sets the value of an input or select and fires the events the app listens for. */
    async setValue(selector, value, index = 0) {
      await ui.until(
        `${selector} exists`,
        'return document.querySelectorAll(arguments[0]).length > arguments[1];',
        [selector, index]
      );
      await page.evaluate(
        `const e = document.querySelectorAll(arguments[0])[arguments[2]];
         const proto = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
         Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, arguments[1]);
         e.dispatchEvent(new Event('input', { bubbles: true }));
         e.dispatchEvent(new Event('change', { bubbles: true }));`,
        [selector, value, index]
      );
    },

    /** Focuses an element so that key presses go to it. */
    focus: (selector) =>
      page.evaluate(
        'const e = document.querySelector(arguments[0]); e.focus(); return document.activeElement === e;',
        [selector]
      ),

    /** Presses a key, optionally with modifiers held (for example Key.Alt). */
    async press(key, ...modifiers) {
      // A short pause lets focus handlers and re-renders finish; sending keys
      // to an element that is just being re-focused can stall Marionette.
      await page.sleep(150);
      await page.press(`${modifiers.join('')}${key}${modifiers.length ? Key.Null : ''}`);
    },

    /** Opens a folder picker and chooses the folder with this name. */
    async pickFolder(buttonSelector, name) {
      await ui.click(buttonSelector);
      await ui.untilText('.picker__item', name);
      await page.evaluate(
        `const e = [...document.querySelectorAll('.picker__item')].find(i => i.innerText.trim() === arguments[0]);
         e.click();`,
        [name]
      );
      await ui.until('folder picker closed', 'return !document.querySelector(".popover.picker");');
    },

    /** Goes to a view through the navigation (keeps the mocked state). */
    async navigate(label) {
      await ui.clickText('.nav__item', label);
      await ui.until(
        'page loaded',
        'return !!document.querySelector(".page") && !document.querySelector(".page--loading");'
      );
    },

    /** Gives CSS transitions and debounces a moment to settle. */
    settle: (ms = 250) => page.sleep(Math.min(ms, 300)),

    async screenshot(name) {
      const path = join(failures, `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
      try {
        await page.screenshot(path);
      } catch {
        return null;
      }
      return path;
    },
  };
  return ui;
}

/**
 * Registers a test. On failure a screenshot is saved and its path is added
 * to the error message. Pass `{ todo: 'BUG: ...' }` for known application bugs.
 */
export function uiTest(ui, name, optionsOrFn, maybeFn) {
  const options = typeof optionsOrFn === 'function' ? {} : optionsOrFn;
  const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn;
  return test(name, options, async (t) => {
    try {
      await fn(t);
    } catch (error) {
      const path = await ui.screenshot(`${name}`);
      if (error instanceof Error && path) {
        error.message = `${error.message}\n    screenshot: ${path}`;
      }
      throw error;
    }
  });
}
