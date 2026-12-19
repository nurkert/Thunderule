/**
 * A minimal Marionette client: just enough of Firefox's remote protocol to
 * drive the mocked UI in a headless Firefox (same engine as Thunderbird) for
 * screenshots and UI checks. No dependencies.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Connection {
  #socket;
  #buffer = Buffer.alloc(0);
  #pending = new Map();
  #nextId = 1;
  #hello;

  constructor(socket) {
    this.#socket = socket;
    this.#hello = new Promise((resolve) => {
      this.#pending.set('hello', resolve);
    });
    socket.on('data', (chunk) => this.#onData(chunk));
  }

  #onData(chunk) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (;;) {
      const colon = this.#buffer.indexOf(0x3a);
      if (colon < 0) {
        return;
      }
      const length = Number(this.#buffer.subarray(0, colon).toString());
      if (this.#buffer.length < colon + 1 + length) {
        return;
      }
      const message = JSON.parse(this.#buffer.subarray(colon + 1, colon + 1 + length).toString());
      this.#buffer = this.#buffer.subarray(colon + 1 + length);
      if (!Array.isArray(message)) {
        this.#pending.get('hello')?.(message);
        this.#pending.delete('hello');
        continue;
      }
      const [, id, error, result] = message;
      const waiter = this.#pending.get(id);
      this.#pending.delete(id);
      if (error) {
        waiter?.reject(new Error(`${error.error}: ${error.message}`));
      } else {
        waiter?.resolve(result);
      }
    }
  }

  async ready() {
    await this.#hello;
  }

  send(name, params = {}) {
    const id = this.#nextId++;
    const body = JSON.stringify([0, id, name, params]);
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.write(`${Buffer.byteLength(body)}:${body}`);
    });
  }

  close() {
    this.#socket.destroy();
  }
}

async function connectWithRetry(port, attempts = 80) {
  for (let i = 0; i < attempts; i++) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = connect(port, '127.0.0.1');
        socket.once('connect', () => resolve(socket));
        socket.once('error', reject);
      });
    } catch {
      await sleep(250);
    }
  }
  throw new Error(`Could not reach Marionette on port ${port}`);
}

/**
 * Starts a headless Firefox and returns a small page-driving API.
 *
 * @param {{ width?: number, height?: number, dark?: boolean, binary?: string, port?: number }} options
 */
export async function launch(options = {}) {
  const {
    width = 1440,
    height = 900,
    dark = false,
    binary = process.env.FIREFOX_BIN || 'firefox',
  } = options;
  const port = options.port ?? 2828 + Math.floor(Math.random() * 2000);
  const profile = await mkdtemp(join(tmpdir(), 'thunderule-ff-'));
  const prefs = {
    'marionette.port': port,
    'browser.shell.checkDefaultBrowser': false,
    'browser.startup.homepage_override.mstone': 'ignore',
    'datareporting.policy.dataSubmissionEnabled': false,
    'toolkit.telemetry.reportingpolicy.firstRun': false,
    'app.update.enabled': false,
    'ui.systemUsesDarkTheme': dark ? 1 : 0,
    'layout.css.prefers-color-scheme.content-override': dark ? 0 : 1,
    'ui.prefersReducedMotion': 1,
    'security.fileuri.strict_origin_policy': false,
  };
  await writeFile(
    join(profile, 'user.js'),
    Object.entries(prefs)
      .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
      .join('\n')
  );
  const child = spawn(
    binary,
    [
      '--headless',
      '--no-remote',
      '--marionette',
      '--profile',
      profile,
      `--width=${width}`,
      `--height=${height}`,
    ],
    { stdio: 'ignore', env: { ...process.env, MOZ_HEADLESS: '1' } }
  );

  const connection = new Connection(await connectWithRetry(port));
  await connection.ready();
  await connection.send('WebDriver:NewSession', {
    capabilities: { alwaysMatch: { acceptInsecureCerts: true } },
  });
  await connection.send('WebDriver:SetWindowRect', { width, height });

  const page = {
    async goto(url) {
      await connection.send('WebDriver:Navigate', { url });
    },
    /** Runs a function body in the page; `arguments` holds the args. */
    async evaluate(script, args = []) {
      const result = await connection.send('WebDriver:ExecuteScript', { script, args });
      return result.value;
    },
    /** Waits until the function body returns something truthy. */
    async waitFor(script, { timeout = 10_000, args = [] } = {}) {
      const deadline = Date.now() + timeout;
      for (;;) {
        const value = await page.evaluate(script, args);
        if (value) {
          return value;
        }
        if (Date.now() > deadline) {
          throw new Error(`Timed out waiting for: ${script}`);
        }
        await sleep(100);
      }
    },
    async waitForText(text, options) {
      return page.waitFor('return document.body.innerText.includes(arguments[0]);', {
        ...options,
        args: [text],
      });
    },
    async find(selector) {
      const result = await connection.send('WebDriver:FindElement', {
        using: 'css selector',
        value: selector,
      });
      return result.value[ELEMENT_KEY];
    },
    async click(selector) {
      await connection.send('WebDriver:ElementClick', { id: await page.find(selector) });
    },
    /** Clicks the first element matching the selector whose text contains `text`. */
    async clickText(selector, text) {
      const found = await page.evaluate(
        `const el = [...document.querySelectorAll(arguments[0])].find(e => e.textContent.includes(arguments[1]));
         if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true;`,
        [selector, text]
      );
      if (!found) {
        throw new Error(`No ${selector} containing "${text}"`);
      }
    },
    async type(selector, text) {
      await connection.send('WebDriver:ElementSendKeys', { id: await page.find(selector), text });
    },
    /** Sends keys to the focused element. */
    async press(text) {
      const result = await connection.send('WebDriver:GetActiveElement');
      await connection.send('WebDriver:ElementSendKeys', { id: result.value[ELEMENT_KEY], text });
    },
    async screenshot(path) {
      const result = await connection.send('WebDriver:TakeScreenshot', { full: false });
      await writeFile(path, Buffer.from(result.value, 'base64'));
    },
    sleep,
    async close() {
      try {
        await connection.send('Marionette:Quit', { flags: ['eForceQuit'] });
      } catch {
        // Already gone.
      }
      connection.close();
      child.kill('SIGKILL');
      await rm(profile, { recursive: true, force: true });
    },
  };
  return page;
}

/** Marionette's key codes for the keys the UI uses. */
export const Key = {
  Enter: '\uE007',
  Escape: '\uE00C',
  Space: '\uE00D',
  ArrowUp: '\uE013',
  ArrowDown: '\uE015',
  Shift: '\uE008',
  Control: '\uE009',
  Alt: '\uE00A',
  Null: '\uE000',
  Delete: '\uE017',
  Tab: '\uE004',
};
