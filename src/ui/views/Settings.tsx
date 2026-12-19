/**
 * Settings and trust: protection list, export and import of rules, backups of
 * the filter file, restrictions, and an honest account of what the add-on may
 * do. Everything per account is rendered once for each visible account.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { BackupInfo, Rule } from '../../shared/model';
import { normalizeEntry } from '../../shared/protection';
import {
  ImportError,
  exportRuleSet,
  exportRules,
  parseExport,
  retargetFolders,
  serializeExport,
} from '../../shared/transfer';
import { uniqueName } from '../../shared/validate';
import { Badge, Notice, Switch, confirm } from '../components/basics';
import { Icon } from '../components/Icon';
import { formatDateTime, formatNumber, locale, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import {
  announce,
  errorText,
  refreshRules,
  reportError,
  saveProtection,
  saveRule,
  setRulesEnabled,
  toast,
  updateSettings,
} from '../state/actions';
import {
  effectiveSettings,
  filterAccounts,
  findFolder,
  policy,
  protectionEntriesOf,
  protectionRuleOf,
  rulesOf,
  visibleAccounts,
} from '../state/store';
import type { AccountInfo } from '../state/store';

type AccountPart = (props: { account: AccountInfo }) => JSX.Element;

/** Renders a per-account part once per visible account, with a sub-heading when there are several. */
function PerAccount(props: { part: AccountPart }): JSX.Element {
  const list = visibleAccounts.value;
  const Part = props.part;
  const several = list.length > 1;
  if (!list.length) {
    return <p class="hint">{t('setNoAccounts')}</p>;
  }
  return (
    <>
      {list.map((account) => (
        <div key={account.id} class="set-account">
          {several && <h3 class="set-account__name">{account.name}</h3>}
          <Part account={account} />
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// 1. Protection list
// ---------------------------------------------------------------------------

function ProtectionPart({ account }: { account: AccountInfo }): JSX.Element {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const entries = protectionEntriesOf(account.id);
  const rule = protectionRuleOf(account.id);
  const broken = rule !== undefined && (!rule.enabled || rule.index !== 0);
  const inputId = `set-prot-${account.id}`;

  async function change(next: string[], done: string, previous: string[]): Promise<void> {
    setBusy(true);
    try {
      await saveProtection(account.id, next);
      toast(done, {
        tone: 'ok',
        actions: [
          {
            label: t('undo'),
            run: async () => {
              try {
                await saveProtection(account.id, previous);
              } catch (failure) {
                reportError(failure);
              }
            },
          },
        ],
      });
    } catch (failure) {
      reportError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function add(): Promise<void> {
    const entry = normalizeEntry(value);
    if (!entry) {
      setError(t('setProtErrEmpty'));
      return;
    }
    if (entries.includes(entry)) {
      setError(t('setProtErrDuplicate', { entry }));
      return;
    }
    setError(null);
    setValue('');
    await change([...entries, entry], t('setProtAdded', { entry }), entries);
  }

  async function fix(): Promise<void> {
    if (!rule) {
      return;
    }
    setBusy(true);
    try {
      if (!rule.enabled) {
        await setRulesEnabled(account.id, [rule], true);
      }
      await saveProtection(account.id, protectionEntriesOf(account.id));
      toast(t('setProtFixed'), { tone: 'ok' });
    } catch (failure) {
      reportError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {broken && rule && (
        <Notice
          tone="warn"
          actions={
            <button type="button" class="btn btn--small" disabled={busy} onClick={() => void fix()}>
              {t('setProtFix')}
            </button>
          }
        >
          {rule.enabled ? t('setProtWarnMoved') : t('setProtWarnDisabled')}
        </Notice>
      )}

      <form
        class="set-add"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <label class="set-add__label" for={inputId}>
          {t('setProtLabel')}
        </label>
        <div class="set-add__row">
          <input
            id={inputId}
            class={`field field--mono set-add__input${error ? ' is-invalid' : ''}`}
            type="text"
            value={value}
            placeholder={t('setProtPlaceholder')}
            autocomplete="off"
            spellcheck={false}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={`${inputId}-msg`}
            onInput={(event) => {
              setValue(event.currentTarget.value);
              setError(null);
            }}
          />
          <button type="submit" class="btn btn--primary" disabled={busy}>
            {t('setProtAdd')}
          </button>
        </div>
        <p
          id={`${inputId}-msg`}
          class={error ? 'set-error' : 'hint'}
          role={error ? 'alert' : undefined}
        >
          {error ?? t('setProtFormat')}
        </p>
      </form>

      {entries.length === 0 ? (
        <p class="set-empty">{t('setProtEmpty')}</p>
      ) : (
        <>
          <p class="set-count" aria-live="polite">
            {plural('setProtCount', entries.length)}
          </p>
          <ul class="set-entries" aria-label={t('setProtListLabel')}>
            {entries.map((entry) => (
              <li key={entry} class="set-entries__item">
                <span class="set-entries__text">{entry}</span>
                <button
                  type="button"
                  class="icon-btn"
                  disabled={busy}
                  aria-label={t('setProtRemove', { entry })}
                  title={t('setProtRemove', { entry })}
                  onClick={() =>
                    void change(
                      entries.filter((other) => other !== entry),
                      t('setProtRemoved', { entry }),
                      entries
                    )
                  }
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function ProtectionSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-prot-h">
      <div class="group__head">
        <h2 id="set-prot-h">{t('setProtTitle')}</h2>
      </div>
      <p class="hint">{t('setProtIntro')}</p>
      <p class="hint">{t('setProtConsequence')}</p>
      <PerAccount part={ProtectionPart} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. Export and import
// ---------------------------------------------------------------------------

function fileSafe(name: string): string {
  const safe = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return safe || 'konto';
}

function localDate(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ImportPlan {
  fileName: string;
  rules: Rule[];
}

const isMissing = (rule: Rule): boolean => rule.actions.some((action) => action.folder?.missing);

function importErrorText(failure: unknown): string {
  if (failure instanceof ImportError) {
    const detail = failure.message.replace(/^[A-Za-z]+:\s*/, '');
    const base = t(`setImportErr_${failure.code}` as MessageKey);
    return failure.code === 'invalidRule' && detail !== failure.code ? `${base} (${detail})` : base;
  }
  return t('setImportErr_other', { detail: errorText(failure) });
}

function TransferPart({ account }: { account: AccountInfo }): JSX.Element {
  const [exported, setExported] = useState<{
    count: number;
    skipped: string[];
  } | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{
    ok: number;
    failures: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inputId = `set-import-${account.id}`;
  const stored = rulesOf(account.id);

  function doExport(): void {
    const { file, skipped } = exportRules({ id: account.id, name: account.name }, stored);
    download(
      `thunderule-${fileSafe(account.name)}-${localDate(new Date())}.json`,
      serializeExport(file)
    );
    setExported({ count: file.rules.length, skipped });
    announce(plural('setExportDone', file.rules.length));
  }

  async function pick(file: File | undefined): Promise<void> {
    setPlan(null);
    setProblem(null);
    setResult(null);
    if (!file) {
      return;
    }
    try {
      const parsed = parseExport(await file.text(), { id: account.id, name: account.name });
      const rules = retargetFolders(
        parsed.rules,
        parsed.account.id,
        account.id,
        (accountId, path) => findFolder({ accountId, path }) !== undefined
      );
      setPlan({ fileName: file.name, rules });
    } catch (failure) {
      setProblem(importErrorText(failure));
    }
  }

  async function run(): Promise<void> {
    if (!plan) {
      return;
    }
    setBusy(true);
    let ok = 0;
    const failures: string[] = [];
    for (const rule of plan.rules) {
      const name = uniqueName(
        rule.name,
        rulesOf(account.id).map((stored) => stored.name)
      );
      try {
        await saveRule({
          accountId: account.id,
          target: null,
          rule: {
            ...rule,
            name,
            enabled: isMissing(rule) ? false : rule.enabled,
          },
          position: rulesOf(account.id).length,
        });
        ok += 1;
      } catch (failure) {
        failures.push(
          t('setImportFailedItem', {
            name: rule.name,
            reason: errorText(failure),
          })
        );
      }
    }
    setBusy(false);
    setPlan(null);
    setResult({ ok, failures });
    if (input.current) {
      input.current.value = '';
    }
    announce(t('setImportDone', { ok, failed: failures.length }));
    if (ok > 0 && !failures.length) {
      toast(plural('setImportToast', ok), { tone: 'ok' });
    }
  }

  const taken = new Set(stored.map((rule) => rule.name));
  const renamed = plan ? plan.rules.filter((rule) => taken.has(rule.name)).map((r) => r.name) : [];
  const missing = plan ? plan.rules.filter(isMissing).map((rule) => rule.name) : [];

  return (
    <div class="set-transfer">
      <div class="set-row">
        <div class="set-row__body">
          <button type="button" class="btn" disabled={stored.length === 0} onClick={doExport}>
            <Icon name="download" />
            {t('setExport')}
          </button>
          {stored.length === 0 && <p class="hint">{t('setExportEmpty')}</p>}
        </div>
      </div>
      <div aria-live="polite">
        {exported && (
          <p class="set-result">
            {plural('setExportDone', exported.count)}
            {exported.skipped.length > 0 && (
              <> {t('setExportSkipped', { names: exported.skipped.join(', ') })}</>
            )}
          </p>
        )}
      </div>

      <div class="set-import">
        <label class="set-add__label" for={inputId}>
          {t('setImportLabel')}
        </label>
        <input
          id={inputId}
          ref={input}
          class="set-file"
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => void pick(event.currentTarget.files?.[0])}
        />
        <p class="hint">{t('setImportHint')}</p>
      </div>

      <div aria-live="polite">
        {problem && <Notice tone="danger">{problem}</Notice>}
        {plan && (
          <div class="set-plan">
            {plan.rules.length === 0 ? (
              <p>{t('setImportNone', { file: plan.fileName })}</p>
            ) : (
              <>
                <p>
                  {plural('setImportSummary', plan.rules.length, {
                    file: plan.fileName,
                  })}
                </p>
                {renamed.length > 0 && (
                  <Notice tone="info">
                    {t('setImportRenamed', { names: renamed.join(', ') })}
                  </Notice>
                )}
                {missing.length > 0 && (
                  <Notice tone="warn">
                    {t('setImportMissing', { names: missing.join(', ') })}
                  </Notice>
                )}
                <div class="set-actions">
                  <button
                    type="button"
                    class="btn btn--primary"
                    disabled={busy}
                    onClick={() => void run()}
                  >
                    <Icon name="upload" />
                    {plural('setImportConfirm', plan.rules.length)}
                  </button>
                  <button
                    type="button"
                    class="btn btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      setPlan(null);
                      if (input.current) {
                        input.current.value = '';
                      }
                    }}
                  >
                    {t('cancel')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {result && (
          <div class="set-plan">
            <p class="set-result">
              {t('setImportDone', {
                ok: result.ok,
                failed: result.failures.length,
              })}
            </p>
            {result.failures.length > 0 && (
              <ul class="set-failures">
                {result.failures.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** One file with the rules of every account, for backups and for moving to another computer. */
function exportAll(): void {
  const files = filterAccounts.value.map(
    (account) => exportRules({ id: account.id, name: account.name }, rulesOf(account.id)).file
  );
  download(
    `thunderule-alle-konten-${localDate(new Date())}.json`,
    serializeExport(exportRuleSet(files))
  );
  announce(
    plural(
      'setExportDone',
      files.reduce((sum, file) => sum + file.rules.length, 0)
    )
  );
}

function TransferSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-trans-h">
      <div class="group__head">
        <h2 id="set-trans-h">{t('setTransTitle')}</h2>
      </div>
      <p class="hint">{t('setTransIntro')}</p>
      {filterAccounts.value.length > 1 && (
        <p>
          <button type="button" class="btn" onClick={exportAll}>
            {t('setExportAll')}
          </button>
        </p>
      )}
      <PerAccount part={TransferPart} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. Backups
// ---------------------------------------------------------------------------

type BackupState =
  | { status: 'loading' }
  | { status: 'error'; detail: string }
  | { status: 'ready'; directory: string; backups: BackupInfo[] };

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${formatNumber(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = new Intl.NumberFormat(locale, {
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
  return `${text} ${units[unit]}`;
}

function BackupsPart({ account }: { account: AccountInfo }): JSX.Element {
  const [state, setState] = useState<BackupState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);

  async function load(): Promise<void> {
    setState({ status: 'loading' });
    try {
      const { directory, backups } = await messenger.thunderule.listBackups(account.id);
      setState({ status: 'ready', directory, backups });
    } catch (failure) {
      setState({ status: 'error', detail: errorText(failure) });
    }
  }

  useEffect(() => {
    void load();
  }, [account.id]);

  async function create(): Promise<void> {
    setBusy(true);
    try {
      const { name } = await messenger.thunderule.createBackup(account.id);
      toast(name ? t('setBackCreated') : t('setBackNothing'), {
        tone: name ? 'ok' : 'neutral',
      });
      await load();
    } catch (failure) {
      reportError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function restore(backup: BackupInfo): Promise<void> {
    const date = formatDateTime(backup.created);
    const ok = await confirm({
      title: t('setBackRestoreTitle', { date }),
      body: t('setBackRestoreBody', { account: account.name }),
      confirmLabel: t('setBackRestore'),
      danger: true,
    });
    if (!ok) {
      return;
    }
    setBusy(true);
    try {
      await messenger.thunderule.restoreBackup(account.id, backup.name);
      await refreshRules(account.id);
      toast(t('setBackRestored', { date }), { tone: 'ok' });
      await load();
    } catch (failure) {
      reportError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="set-backups" aria-live="polite">
      <div class="set-row">
        <button
          type="button"
          class="btn"
          disabled={busy || state.status === 'loading'}
          onClick={() => void create()}
        >
          {t('setBackCreate')}
        </button>
      </div>
      {state.status === 'loading' && <p class="hint">{t('setBackLoading')}</p>}
      {state.status === 'error' && (
        <Notice
          tone="danger"
          actions={
            <button type="button" class="btn btn--small" onClick={() => void load()}>
              {t('setBackRetry')}
            </button>
          }
        >
          {t('setBackLoadError', { detail: state.detail })}
        </Notice>
      )}
      {state.status === 'ready' && (
        <>
          {state.backups.length === 0 ? (
            <p class="set-empty">{t('setBackEmpty')}</p>
          ) : (
            <ul class="set-backlist" aria-label={t('setBackListLabel')}>
              {state.backups.map((backup) => (
                <li key={backup.name} class="set-backlist__item">
                  <span class="set-backlist__date">{formatDateTime(backup.created)}</span>
                  <span class="set-backlist__size muted">{formatSize(backup.size)}</span>
                  <button
                    type="button"
                    class="btn btn--small"
                    disabled={busy}
                    onClick={() => void restore(backup)}
                  >
                    {t('setBackRestore')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p class="hint">
            {t('setBackFolder')}: <code class="set-path">{state.directory}</code>
          </p>
        </>
      )}
    </div>
  );
}

function BackupsSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-back-h">
      <div class="group__head">
        <h2 id="set-back-h">{t('setBackTitle')}</h2>
      </div>
      <p class="hint">{t('setBackIntro')}</p>
      <PerAccount part={BackupsPart} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. Restrictions
// ---------------------------------------------------------------------------

function LockRow(props: {
  id: 'lockDelete' | 'lockForward';
  label: MessageKey;
  hint: MessageKey;
}): JSX.Element {
  const forced = policy.value[props.id] !== undefined;
  const checked = effectiveSettings.value[props.id];
  const labelId = `set-${props.id}`;
  return (
    <div class="set-lock">
      <div class="set-lock__text">
        <span id={labelId} class="set-lock__label">
          {t(props.label)}
        </span>
        <p class="hint">{t(props.hint)}</p>
        {forced && (
          <p class="set-forced">
            <Badge tone="info" icon="shield">
              {t('setLockForced')}
            </Badge>
          </p>
        )}
      </div>
      <Switch
        checked={checked}
        label={t(props.label)}
        disabled={forced}
        onChange={(next) => {
          void updateSettings({ [props.id]: next }).catch(reportError);
        }}
      />
    </div>
  );
}

function RestrictionsSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-lock-h">
      <div class="group__head">
        <h2 id="set-lock-h">{t('setLockTitle')}</h2>
      </div>
      <p class="hint">{t('setLockIntro')}</p>
      <LockRow id="lockDelete" label="setLockDelete" hint="setLockDeleteHint" />
      <LockRow id="lockForward" label="setLockForward" hint="setLockForwardHint" />
      <p class="hint">{t('setLockAdmin')}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 5. Permissions and trust
// ---------------------------------------------------------------------------

const PERMISSIONS = [
  'accountsRead',
  'accountsFolders',
  'messagesRead',
  'messagesTagsList',
  'storage',
  'menus',
  'alarms',
  'experiment',
] as const;

const SOURCE_URL = 'https://github.com/nurkert/Thunderule';

function TrustSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-trust-h">
      <div class="group__head">
        <h2 id="set-trust-h">{t('setTrustTitle')}</h2>
      </div>
      <p class="hint">{t('setTrustIntro')}</p>
      <dl class="set-perms" aria-label={t('setPermLabel')}>
        {PERMISSIONS.map((id) => (
          <div key={id} class="set-perms__row">
            <dt>
              <code>{id === 'experiment' ? 'experiment_apis' : id}</code>
            </dt>
            <dd>{t(`setPerm_${id}` as MessageKey)}</dd>
          </div>
        ))}
      </dl>
      <h3 class="set-sub">{t('setExpTitle')}</h3>
      <p class="hint">{t('setExpBody')}</p>
      <p class="hint">{t('setExpUse')}</p>
      <h3 class="set-sub">{t('setNetTitle')}</h3>
      <p class="hint">{t('setNetBody')}</p>
      <p class="set-meta">
        <span>{t('setVersion', { version: __VERSION__ })}</span>
        <span>
          {t('setSource')}:{' '}
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            {t('setSourceText')}
          </a>
        </span>
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 6. Hints
// ---------------------------------------------------------------------------

function HintsSection(): JSX.Element {
  return (
    <section class="group set-section" aria-labelledby="set-hints-h">
      <div class="group__head">
        <h2 id="set-hints-h">{t('setHintsTitle')}</h2>
      </div>
      <p class="hint">{t('setHintsBody')}</p>
      <div class="set-row">
        <button
          type="button"
          class="btn"
          onClick={() =>
            void updateSettings({
              orderHintDismissed: false,
              welcomeDismissed: false,
            })
              .then(() => toast(t('setHintsDone'), { tone: 'ok' }))
              .catch(reportError)
          }
        >
          {t('setHintsReset')}
        </button>
      </div>
    </section>
  );
}

export function SettingsView(): JSX.Element {
  return (
    <div class="page set">
      <header class="page__head">
        <div>
          <h1>{t('setTitle')}</h1>
          <p class="page__sub">{t('setSubtitle')}</p>
        </div>
      </header>
      <div class="set-column">
        <ProtectionSection />
        <TransferSection />
        <BackupsSection />
        <RestrictionsSection />
        <TrustSection />
        <HintsSection />
      </div>
    </div>
  );
}
