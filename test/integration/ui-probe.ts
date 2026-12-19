/**
 * Loaded into the real UI page in the test build only. It checks that the
 * interface actually renders inside Thunderbird (content security policy,
 * styles, data from the experiment API) and reports what it sees to the
 * self-test in the background script.
 */
interface ProbeReport {
  ready: boolean;
  fatal: string | null;
  language: string;
  background: string;
  ruleRows: number;
  sentences: string[];
  cleanup: string;
  selection: string;
  violations: string[];
}

const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(`${event.violatedDirective}: ${event.blockedURI || event.sample}`);
});

function until(test: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = (): void => {
      if (test()) {
        resolve(true);
      } else if (Date.now() - started > timeoutMs) {
        resolve(false);
      } else {
        setTimeout(tick, 100);
      }
    };
    tick();
  });
}

async function show(view: string, loaded: string): Promise<string> {
  location.hash = `#/${view}`;
  const ok = await until(() => !!document.querySelector(loaded), 10_000);
  const error = document.querySelector('.notice--danger')?.textContent ?? '';
  return ok && !error ? 'ok' : `not rendered${error ? `: ${error}` : ''}`;
}

async function probe(): Promise<void> {
  const ready = await until(
    () => !!document.querySelector('.page') && !document.querySelector('.page--loading'),
    15_000
  );
  await until(() => document.querySelectorAll('.rule').length > 0, 5000);
  const report: ProbeReport = {
    ready,
    fatal: document.querySelector('.main > .page > .notice--danger')?.textContent ?? null,
    language: document.documentElement.lang,
    background: getComputedStyle(document.body).backgroundColor,
    ruleRows: document.querySelectorAll('.rule').length,
    sentences: [...document.querySelectorAll('.rule__sentence')].map(
      (node) => node.textContent ?? ''
    ),
    cleanup: '',
    selection: '',
    violations,
  };
  report.cleanup = await show('cleanup', '.clean__headline, .clean .empty');
  report.selection = await show('selection', '.sel__panel');
  await messenger.runtime.sendMessage({ thunderuleProbe: report });
}

void probe();
