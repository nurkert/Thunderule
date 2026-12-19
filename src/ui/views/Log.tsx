/**
 * Protokoll: what rules did. Shows the manual runs made through Thunderule
 * (with undo) and Thunderbird's own filter log per account, with a per-rule
 * summary that also exposes rules that never matched.
 */
import type { JSX } from 'preact';
import { RuleHistory } from './History';
import { baseName } from '../../shared/alternatives';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isProtectionRule } from '../../shared/protection';
import type { ActionType, LogEntry } from '../../shared/model';
import { Badge, EmptyState, Notice, Switch, confirm } from '../components/basics';
import { Icon } from '../components/Icon';
import { VirtualList } from '../components/lists';
import { formatDateTime, formatListDate, formatNumber, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { errorText, reportError, setLogging, toast, undoRun } from '../state/actions';
import type { RunRecord } from '../state/store';
import { canUndoRun, rulesByAccount, rulesOf, runs, visibleAccounts } from '../state/store';

const api = messenger.thunderule;
const ROW_HEIGHT = 32;
const MAX_ENTRIES = 20000;
const DAY = 86_400_000;

type Range = '7' | '30' | 'all';
const RANGES: Range[] = ['7', '30', 'all'];

interface Row {
  accountId: string;
  accountName: string;
  entry: LogEntry;
  /** Lower-cased sender and subject for searching. */
  haystack: string;
}

interface AccountLog {
  accountId: string;
  accountName: string;
  logging: boolean;
  error: string | null;
  count: number;
}

interface Loaded {
  rows: Row[];
  accounts: AccountLog[];
}

interface Summary {
  key: string;
  accountId: string;
  accountName: string;
  rule: string;
  mails: number;
  last: number | null;
}

function rangeLabel(range: Range): string {
  return t(range === 'all' ? 'logRangeAll' : range === '7' ? 'logRange7' : 'logRange30');
}

function entryTime(entry: LogEntry): string {
  return entry.time == null ? entry.rawTime || t('logUnknownTime') : formatListDate(entry.time);
}

function folderName(entry: LogEntry): string {
  const folder = entry.folder;
  if (!folder) {
    return '';
  }
  return folder.name ?? folder.path.split('/').filter(Boolean).pop() ?? folder.path;
}

function actionText(entry: LogEntry): string {
  const key = `action_${entry.action satisfies ActionType}` as MessageKey;
  const label = t(key);
  const base = label === key ? t('action_unknown') : label;
  const folder = folderName(entry);
  return (entry.action === 'move' || entry.action === 'copy') && folder
    ? `${base}: ${folder}`
    : base;
}

function summarise(rows: Row[], dead: Summary[]): { active: Summary[]; none: Summary[] } {
  const messages = new Map<string, { summary: Summary; seen: Set<string> }>();
  for (const row of rows) {
    const { entry } = row;
    const key = `${row.accountId}\u0000${entry.rule}`;
    let slot = messages.get(key);
    if (!slot) {
      slot = {
        summary: {
          key,
          accountId: row.accountId,
          accountName: row.accountName,
          rule: entry.rule,
          mails: 0,
          last: null,
        },
        seen: new Set(),
      };
      messages.set(key, slot);
    }
    const message = [entry.author, entry.subject, entry.messageDate].join('\u0000');
    if (!slot.seen.has(message)) {
      slot.seen.add(message);
      slot.summary.mails += 1;
    }
    if (entry.time != null && (slot.summary.last == null || entry.time > slot.summary.last)) {
      slot.summary.last = entry.time;
    }
  }
  const active = [...messages.values()].map((slot) => slot.summary);
  active.sort((a, b) => b.mails - a.mails || a.rule.localeCompare(b.rule));
  const none = dead.filter((summary) => !messages.has(summary.key));
  none.sort((a, b) => a.rule.localeCompare(b.rule));
  return { active, none };
}

export function LogView(): JSX.Element {
  const accountsNow = visibleAccounts.value;
  const accountIds = accountsNow.map((account) => account.id).join('|');
  const multi = accountsNow.length > 1;

  const [range, setRange] = useState<Range>('30');
  const [ruleFilter, setRuleFilter] = useState('');
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const generation = useRef(0);

  const reload = useCallback((): void => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    const mine = ++generation.current;
    const targets = visibleAccounts.value;
    setLoading(true);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), 300);
    const since = range === 'all' ? undefined : Date.now() - Number(range) * DAY;
    void Promise.all(
      targets.map(async (account) => {
        try {
          const result = await api.readLog(account.id, {
            since,
            limit: MAX_ENTRIES,
          });
          const rows = result.entries.map<Row>((entry) => ({
            accountId: account.id,
            accountName: account.name,
            // Alternatives are logged under their own filter names; show the rule they belong to.
            entry: { ...entry, rule: baseName(entry.rule) },
            haystack: `${entry.author}\n${entry.subject}`.toLowerCase(),
          }));
          const log: AccountLog = {
            accountId: account.id,
            accountName: account.name,
            logging: result.logging,
            error: null,
            count: rows.length,
          };
          return { rows, log };
        } catch (error) {
          const log: AccountLog = {
            accountId: account.id,
            accountName: account.name,
            logging: rulesByAccount.value[account.id]?.list?.logging ?? false,
            error: errorText(error),
            count: 0,
          };
          return { rows: [] as Row[], log };
        }
      })
    ).then((results) => {
      if (mine !== generation.current) {
        return;
      }
      clearTimeout(timer);
      const rows = results.flatMap((result) => result.rows);
      rows.sort((a, b) => (b.entry.time ?? 0) - (a.entry.time ?? 0));
      setLoaded({ rows, accounts: results.map((result) => result.log) });
      setLoading(false);
      setSlow(false);
    });
    return () => clearTimeout(timer);
  }, [accountIds, range, reloadKey]);

  const rows = loaded?.rows ?? [];

  const ruleNames = useMemo(
    () => [...new Set(rows.map((row) => row.entry.rule))].sort((a, b) => a.localeCompare(b)),
    [rows]
  );

  // A rule filter that no longer exists in the data would hide everything.
  const activeRule = ruleNames.includes(ruleFilter) ? ruleFilter : '';

  const summary = useMemo(() => {
    const dead: Summary[] = [];
    for (const account of visibleAccounts.value) {
      for (const rule of rulesOf(account.id)) {
        if (!isProtectionRule(rule)) {
          dead.push({
            key: `${account.id}\u0000${rule.name}`,
            accountId: account.id,
            accountName: account.name,
            rule: rule.name,
            mails: 0,
            last: null,
          });
        }
      }
    }
    return summarise(rows, dead);
    // rulesByAccount is read through rulesOf; depend on its value explicitly.
  }, [rows, rulesByAccount.value, accountIds]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (!activeRule || row.entry.rule === activeRule) && (!needle || row.haystack.includes(needle))
    );
  }, [rows, activeRule, query]);

  const filtered = Boolean(activeRule || query.trim());
  const logAccounts = loaded?.accounts ?? [];
  const failed = logAccounts.filter((account) => account.error);
  const anyOn = accountsNow.some((account) => rulesByAccount.value[account.id]?.list?.logging);
  const truncated = logAccounts.some((account) => account.count >= MAX_ENTRIES);

  if (!accountsNow.length) {
    return (
      <div class="page log">
        <LogHead onRefresh={reload} />
        <EmptyState title={t('logNoAccounts')}>{t('logNoAccountsBody')}</EmptyState>
      </div>
    );
  }

  return (
    <div class="page log">
      <LogHead onRefresh={reload} busy={loading} />

      <section class="group log-accounts" aria-labelledby="log-settings-head">
        <div class="group__head">
          <h2 id="log-settings-head">{t('logSettingsHead')}</h2>
        </div>
        {accountsNow.map((account) => (
          <AccountRow key={account.id} id={account.id} name={account.name} onChanged={reload} />
        ))}
      </section>

      <section class="group log-runs" aria-labelledby="log-runs-head">
        <div class="group__head">
          <h2 id="log-runs-head">{t('logRunsHead')}</h2>
        </div>
        <RunList multi={multi} />
      </section>

      <RuleHistory />

      <section class="group log-entries" aria-labelledby="log-entries-head">
        <div class="group__head">
          <h2 id="log-entries-head">{t('logEntriesHead')}</h2>
        </div>

        <div class="toolbar log-controls">
          <div class="segmented" role="group" aria-label={t('logRange')}>
            {RANGES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={range === option}
                onClick={() => setRange(option)}
              >
                {rangeLabel(option)}
              </button>
            ))}
          </div>
          <label class="log-select">
            <span class="sr-only">{t('logRuleFilter')}</span>
            <select
              class="field"
              value={activeRule}
              onChange={(event) => setRuleFilter(event.currentTarget.value)}
            >
              <option value="">{t('logRuleFilterAll')}</option>
              {ruleNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label class="search log-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label={t('logSearch')}
              placeholder={t('logSearchPlaceholder')}
              value={query}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <span class="toolbar__spacer" />
          <span class="muted log-count" role="status" aria-live="polite">
            {loaded && !failed.length
              ? filtered
                ? t('logShownOf', {
                    shown: formatNumber(shown.length),
                    total: formatNumber(rows.length),
                  })
                : plural('logShownCount', shown.length)
              : ''}
          </span>
        </div>

        {failed.map((account) => (
          <Notice
            key={account.accountId}
            tone="danger"
            actions={
              <button type="button" class="btn btn--small" onClick={reload}>
                {t('logRetry')}
              </button>
            }
          >
            {t('logError', {
              account: account.accountName,
              detail: account.error ?? '',
            })}
          </Notice>
        ))}
        {truncated && <Notice tone="info">{t('logTruncated', { count: MAX_ENTRIES })}</Notice>}

        {loading && slow && (
          <p class="muted log-loading" role="status">
            {t('logLoading')}
          </p>
        )}

        {loaded && (
          <>
            <Summaries
              active={summary.active}
              none={summary.none}
              multi={multi}
              selected={activeRule}
              onPick={(rule) => setRuleFilter(rule === activeRule ? '' : rule)}
            />
            <EntryList
              rows={shown}
              multi={multi}
              empty={rows.length ? 'filter' : failed.length ? 'none' : anyOn ? 'range' : 'off'}
              onReset={() => {
                setRuleFilter('');
                setQuery('');
              }}
              dim={loading}
            />
          </>
        )}
      </section>

      {loaded && (
        <section class="log-danger" aria-label={t('logClear')}>
          {accountsNow.map((account) => (
            <ClearButton key={account.id} id={account.id} name={account.name} onCleared={reload} />
          ))}
        </section>
      )}
    </div>
  );
}

function LogHead(props: { onRefresh: () => void; busy?: boolean }): JSX.Element {
  return (
    <header class="page__head">
      <div>
        <h1>{t('logTitle')}</h1>
        <p class="page__sub">{t('logSubtitle')}</p>
      </div>
      <button type="button" class="btn" onClick={props.onRefresh} disabled={props.busy}>
        <Icon name="refresh" />
        {t('logRefresh')}
      </button>
    </header>
  );
}

function AccountRow(props: { id: string; name: string; onChanged: () => void }): JSX.Element {
  const logging = rulesByAccount.value[props.id]?.list?.logging ?? false;
  const [busy, setBusy] = useState(false);
  return (
    <div class="log-account">
      <div class="log-account__main">
        <span class="log-account__name" title={props.name}>
          {props.name}
        </span>
        <label class="log-account__switch">
          <Switch
            checked={logging}
            label={t('logKeep')}
            disabled={busy}
            onChange={(enabled) => {
              setBusy(true);
              setLogging(props.id, enabled)
                .then(props.onChanged)
                .catch((error: unknown) => {
                  toast(t('logLoggingFailed', { account: props.name }), {
                    tone: 'danger',
                  });
                  reportError(error);
                })
                .finally(() => setBusy(false));
            }}
          />
          <span aria-hidden="true">{t('logKeep')}</span>
        </label>
      </div>
      <p class="hint log-account__note">{logging ? t('logKeepNote') : t('logOffNote')}</p>
    </div>
  );
}

function RunList(props: { multi: boolean }): JSX.Element {
  const ids = new Set(visibleAccounts.value.map((account) => account.id));
  const list = runs.value.filter((run) => ids.has(run.accountId)).sort((a, b) => b.time - a.time);
  if (!list.length) {
    return <EmptyState title={t('logRunsEmpty')}>{t('logRunsEmptyBody')}</EmptyState>;
  }
  return (
    <ul class="log-runs__list" aria-label={t('logRunsList')}>
      {list.map((run) => (
        <RunItem key={run.id} run={run} multi={props.multi} />
      ))}
    </ul>
  );
}

function RunItem({ run, multi }: { run: RunRecord; multi: boolean }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const canUndo = canUndoRun(run);
  const names = run.ruleNames.join(', ') || t('logRunNoRules');
  const folders = run.folders.map((folder) => folder.name).join(', ');
  const account = multi ? visibleAccounts.value.find((a) => a.id === run.accountId)?.name : '';
  const time = formatDateTime(run.time);
  return (
    <li class="log-run">
      <time class="log-run__time" dateTime={new Date(run.time).toISOString()}>
        {time}
      </time>
      <span class="log-run__rules" title={names}>
        {names}
        {run.once && (
          <>
            {' '}
            <Badge tone="info" title={t('logRunOnceTitle')}>
              {t('logRunOnce')}
            </Badge>
          </>
        )}
      </span>
      <span class="log-run__folders muted" title={folders}>
        {[account, folders].filter(Boolean).join(' · ')}
      </span>
      <span class="log-run__count">{plural('logRunMatched', run.matched)}</span>
      <span class="log-run__state">
        {canUndo ? (
          <button
            type="button"
            class="btn btn--small"
            disabled={busy}
            aria-label={t('logRunUndoAria', { time })}
            onClick={() => {
              setBusy(true);
              undoRun(run.id)
                .catch(reportError)
                .finally(() => setBusy(false));
            }}
          >
            {t('undo')}
          </button>
        ) : run.undone ? (
          <span class="muted">{t('logRunUndone')}</span>
        ) : (
          <span class="muted">{t('logRunNoMoves')}</span>
        )}
      </span>
    </li>
  );
}

function Summaries(props: {
  active: Summary[];
  none: Summary[];
  multi: boolean;
  selected: string;
  onPick: (rule: string) => void;
}): JSX.Element | null {
  if (!props.active.length && !props.none.length) {
    return null;
  }
  const item = (summary: Summary): JSX.Element => (
    <li key={summary.key}>
      <button
        type="button"
        class="log-sum"
        aria-pressed={props.selected === summary.rule}
        title={t('logSummaryFilter', { rule: summary.rule })}
        disabled={summary.mails === 0}
        onClick={() => props.onPick(summary.rule)}
      >
        <span class="log-sum__name">{summary.rule}</span>
        {props.multi && (
          <span
            class="log-sum__account muted"
            title={t('logSummaryAccount', { account: summary.accountName })}
          >
            {summary.accountName}
          </span>
        )}
        {summary.mails > 0 && (
          <>
            <span class="log-sum__count">{plural('logSummaryMails', summary.mails)}</span>
            {summary.last != null && (
              <span class="log-sum__last muted">
                {t('logSummaryLast', { time: formatListDate(summary.last) })}
              </span>
            )}
          </>
        )}
      </button>
    </li>
  );
  return (
    <div class="log-summary">
      <h3 class="log-summary__head">{t('logSummaryHead')}</h3>
      {props.active.length > 0 && <ul class="log-summary__list">{props.active.map(item)}</ul>}
      {props.none.length > 0 && (
        <>
          <h3 class="log-summary__head log-summary__head--none">
            {t('logSummaryNone')} <span class="muted">({formatNumber(props.none.length)})</span>
          </h3>
          <p class="hint">{t('logSummaryNoneHint')}</p>
          <ul class="log-summary__list log-summary__list--none">{props.none.map(item)}</ul>
        </>
      )}
    </div>
  );
}

function EntryList(props: {
  rows: Row[];
  multi: boolean;
  empty: 'filter' | 'range' | 'off' | 'none';
  onReset: () => void;
  dim: boolean;
}): JSX.Element {
  if (!props.rows.length) {
    if (props.empty === 'none') {
      return <></>;
    }
    if (props.empty === 'filter') {
      return (
        <EmptyState
          title={t('logEmptyFilter')}
          actions={
            <button type="button" class="btn" onClick={props.onReset}>
              {t('logEmptyFilterReset')}
            </button>
          }
        >
          {t('logEmptyFilterBody')}
        </EmptyState>
      );
    }
    return props.empty === 'off' ? (
      <EmptyState title={t('logAllOff')}>{t('logAllOffBody')}</EmptyState>
    ) : (
      <EmptyState title={t('logEmptyRange')}>{t('logEmptyRangeBody')}</EmptyState>
    );
  }
  return (
    <div class={`log-table${props.dim ? ' is-dim' : ''}`}>
      <div class="log-row log-row--head" aria-hidden="true">
        <span>{t('logColTime')}</span>
        <span>{t('logColRule')}</span>
        <span>{t('logColAction')}</span>
        <span>{t('logColSender')}</span>
        <span>{t('logColSubject')}</span>
      </div>
      <VirtualList
        class="log-vlist"
        label={t('logListLabel')}
        items={props.rows}
        rowHeight={ROW_HEIGHT}
        renderRow={(row, index) => <EntryRow key={index} row={row} multi={props.multi} />}
      />
    </div>
  );
}

function EntryRow({ row, multi }: { row: Row; multi: boolean }): JSX.Element {
  const { entry } = row;
  const time =
    entry.time == null ? entry.rawTime || t('logUnknownTime') : formatDateTime(entry.time);
  const action = actionText(entry);
  const subject = entry.subject || t('logNoSubject');
  const rule = multi ? `${entry.rule} (${row.accountName})` : entry.rule;
  return (
    <div class="log-row" role="listitem">
      <span class="log-cell log-cell--time" title={time}>
        {entryTime(entry)}
      </span>
      <span class="log-cell log-cell--rule" title={rule}>
        {entry.rule}
        {multi && <span class="muted"> · {row.accountName}</span>}
      </span>
      <span class="log-cell" title={action}>
        {action}
      </span>
      <span class="log-cell" title={entry.author}>
        {entry.author}
      </span>
      <span class="log-cell" title={subject}>
        {subject}
      </span>
    </div>
  );
}

function ClearButton(props: { id: string; name: string; onCleared: () => void }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      class="btn btn--small btn--danger-outline"
      disabled={busy}
      aria-label={t('logClearAria', { account: props.name })}
      onClick={async () => {
        const ok = await confirm({
          title: t('logClearTitle', { account: props.name }),
          body: t('logClearBody'),
          confirmLabel: t('logClear'),
          danger: true,
        });
        if (!ok) {
          return;
        }
        setBusy(true);
        try {
          await api.clearLog(props.id);
          toast(t('logClearDone', { account: props.name }), { tone: 'ok' });
          props.onCleared();
        } catch (error) {
          reportError(error);
        } finally {
          setBusy(false);
        }
      }}
    >
      {t('logClear')}
      {` · ${props.name}`}
    </button>
  );
}
