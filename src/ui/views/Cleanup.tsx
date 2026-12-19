/**
 * The cleanup assistant: scans a folder, shows which senders, domains and
 * subject tags fill it, and turns a group into a rule in one step. Each
 * group shows its newest messages and the exact count before anything moves.
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { emptyRule } from '../../shared/model';
import type { Action, FolderRef, PreviewResult, Rule, ScanResult, Term } from '../../shared/model';
import { organisationLabel } from '../../shared/commonality';
import { isProtectedAuthor } from '../../shared/protection';
import { suggestName, uniqueName } from '../../shared/validate';
import { Icon } from '../components/Icon';
import { Badge, EmptyState, Notice, RuleSentence } from '../components/basics';
import { FolderSelect, MessageRow } from '../components/lists';
import { formatMonth, formatNumber, formatPercent, phrases, plural, t } from '../i18n';
import {
  errorText,
  executeRun,
  planRun,
  protectSender,
  reportError,
  saveRule,
  undoRun,
  updateSettings,
} from '../state/actions';
import { openEditorForDraft } from '../state/navigation';
import {
  accountById,
  inboxOf,
  primaryAccount,
  protectionEntriesOf,
  rulesOf,
  settings,
  tagName,
} from '../state/store';

type Grouping = 'sender' | 'domain' | 'tag';
const MIN_GROUP = 5;
const MAX_ROWS = 150;

interface Group {
  key: string;
  /** What is shown as the group's identity: an address, a domain or a tag. */
  label: string;
  detail: string;
  count: number;
  unread: number;
  oldest: number;
  newest: number;
  known: boolean;
  protectedSender: boolean;
  /** The protection-list entry that would cover the group. */
  protectEntry: string | null;
  terms: Term[];
  folderName: string;
}

interface Done {
  moved: number;
  folder: string;
  /** Name of the rule saved with this step, if any. */
  ruleName: string | null;
  runId: string;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function buildGroups(scan: ScanResult, grouping: Grouping, protection: string[]): Group[] {
  switch (grouping) {
    case 'sender':
      return scan.senders.map((sender) => ({
        key: `sender:${sender.address}`,
        label: sender.address,
        detail: sender.name,
        count: sender.count,
        unread: sender.unread,
        oldest: sender.oldest,
        newest: sender.newest,
        known: sender.known,
        protectedSender: isProtectedAuthor(`<${sender.address}>`, protection),
        protectEntry: sender.address,
        terms: [{ field: 'from', op: 'is', value: sender.address }],
        folderName: capitalise(organisationLabel(sender.address.split('@')[1] ?? '')),
      }));
    case 'domain':
      return scan.domains.map((domain) => ({
        key: `domain:${domain.domain}`,
        label: `@${domain.domain}`,
        detail: plural('cleanSenders', domain.senders),
        count: domain.count,
        unread: domain.unread,
        oldest: domain.oldest,
        newest: domain.newest,
        known: scan.senders.some(
          (sender) => sender.known && sender.address.endsWith(`@${domain.domain}`)
        ),
        protectedSender: protection.includes(`@${domain.domain}`),
        protectEntry: `@${domain.domain}`,
        terms: [{ field: 'from', op: 'endsWith', value: `@${domain.domain}` }],
        folderName: capitalise(organisationLabel(domain.domain) || domain.domain),
      }));
    case 'tag':
      return scan.tags.map((tag) => ({
        key: `tag:${tag.tag}`,
        label: `[${tag.tag}]`,
        detail: t('cleanTagDetail'),
        count: tag.count,
        unread: tag.unread,
        oldest: tag.oldest,
        newest: tag.newest,
        known: false,
        protectedSender: false,
        protectEntry: null,
        terms: [{ field: 'subject', op: 'contains', value: `[${tag.tag}]` }],
        folderName: tag.tag,
      }));
  }
}

function GroupDetail(props: {
  group: Group;
  accountId: string;
  folder: FolderRef;
  onDone: (done: Done) => void;
  onClose: () => void;
}): JSX.Element {
  const { group, accountId, folder } = props;
  const [target, setTarget] = useState<FolderRef | null>(() => {
    const names = [group.folderName.toLowerCase()];
    if (
      /newsletter|news|digest|noreply|no-reply/.test(`${group.label} ${group.detail}`.toLowerCase())
    ) {
      names.push('newsletter');
    }
    const match = accountById(accountId)?.folders.find((candidate) =>
      names.includes(candidate.name.toLowerCase())
    );
    return match ? { accountId: match.accountId, path: match.path, name: match.name } : null;
  });
  const [keep, setKeep] = useState(true);
  const [markRead, setMarkRead] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const actions: Action[] = [
    { type: 'move', folder: target ?? undefined },
    ...(markRead ? [{ type: 'markRead' as const }] : []),
  ];
  const rule: Rule = { ...emptyRule(), terms: group.terms, actions };

  useEffect(() => {
    let stale = false;
    messenger.thunderule
      .preview({
        channel: 'cleanup-group',
        accountId,
        rule: {
          ...emptyRule(),
          name: 'group',
          terms: group.terms,
          actions: [{ type: 'markRead' }],
        },
        folders: [{ accountId: folder.accountId, path: folder.path }],
        limit: 5,
        watch: protectionEntriesOf(accountId),
      })
      .then((result) => {
        if (!stale && !result.cancelled) {
          setPreview(result);
        }
      })
      .catch((reason: unknown) => {
        if (!stale) {
          setError(errorText(reason));
        }
      });
    return () => {
      stale = true;
    };
  }, [group.key, accountId, folder.accountId, folder.path]);

  const affected = preview ? preview.matched - preview.watched : 0;
  const ready = !!target && !target.missing && affected > 0 && !busy;

  const sort = async (): Promise<void> => {
    if (!ready || !target) {
      return;
    }
    setBusy(true);
    try {
      const named: Rule = {
        ...rule,
        name: uniqueName(
          suggestName(rule, phrases, { tagName }),
          rulesOf(accountId).map((other) => other.name)
        ),
      };
      let ruleName: string | null = null;
      if (keep) {
        ruleName = (await saveRule({ accountId, target: null, rule: named })).name;
      }
      const plan = await planRun(accountId, [named], [folder], !keep);
      // The finished row reports the result, so no toast on top of it.
      const record = await executeRun(plan, { quiet: true });
      props.onDone({
        moved: record.matched,
        folder: target.name ?? target.path,
        ruleName,
        runId: record.id,
      });
    } catch (reason) {
      reportError(reason);
      setBusy(false);
    }
  };

  return (
    <div
      class="clean-detail"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <RuleSentence rule={rule} />
      {error && <Notice tone="danger">{error}</Notice>}
      {preview && preview.messages.length > 0 && (
        <div class="clean-detail__samples">
          <p class="clean-detail__samples-title">
            {t('runSamplesOf', { shown: preview.messages.length, count: preview.matched })}
          </p>
          {preview.messages.map((message) => (
            <MessageRow key={message.id} message={message} />
          ))}
        </div>
      )}
      {preview && preview.watched > 0 && (
        <Notice tone="ok" icon="shield">
          {plural('previewProtectedStay', preview.watched)}
        </Notice>
      )}
      {group.known && <Notice tone="warn">{t('cleanKnownWarning')}</Notice>}
      <div class="clean-detail__form">
        <label for={`target-${group.key}`}>{t('cleanSortInto')}</label>
        <FolderSelect
          id={`target-${group.key}`}
          label={t('targetFolder')}
          accountId={accountId}
          allowCreate
          suggestion={group.folderName}
          value={target}
          onChange={setTarget}
        />
        <label class="check">
          <input
            type="checkbox"
            checked={keep}
            onChange={(event) => setKeep(event.currentTarget.checked)}
          />
          {t('cleanKeepRule')}
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={markRead}
            onChange={(event) => setMarkRead(event.currentTarget.checked)}
          />
          {t('cleanMarkRead')}
        </label>
      </div>
      {!target && (
        <p id={`needs-target-${group.key}`} class="hint">
          {t('cleanNeedsTarget')}
        </p>
      )}
      <div class="clean-detail__buttons">
        <button
          type="button"
          class="btn btn--primary"
          disabled={!ready}
          title={target ? undefined : t('cleanNeedsTarget')}
          aria-describedby={target ? undefined : `needs-target-${group.key}`}
          onClick={() => void sort()}
        >
          {busy
            ? t('runRunning', { count: formatNumber(affected) })
            : preview
              ? plural('cleanSortButton', affected)
              : t('previewChecking')}
        </button>
        <button
          type="button"
          class="btn btn--ghost"
          onClick={() => void openEditorForDraft(accountId, rule, { previewFolders: [folder] })}
        >
          {t('selRefine')}
        </button>
        <button type="button" class="btn btn--ghost" onClick={props.onClose}>
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}

export function CleanupView(): JSX.Element {
  const account = primaryAccount.value;
  const [folder, setFolder] = useState<FolderRef | null>(() => {
    const inbox = account ? inboxOf(account.id) : undefined;
    return inbox ? { accountId: inbox.accountId, path: inbox.path, name: inbox.name } : null;
  });
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [grouping, setGrouping] = useState<Grouping>('sender');
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState<Map<string, Done>>(new Map());
  const [version, setVersion] = useState(0);
  const channel = useRef(`cleanup-${Math.random().toString(36).slice(2)}`).current;

  const accountId = folder?.accountId ?? account?.id ?? '';
  const protection = protectionEntriesOf(accountId);

  useEffect(() => {
    if (!folder) {
      return;
    }
    let stale = false;
    setScan(null);
    setError(null);
    setProgress(null);
    setDone(new Map());
    setOpen(null);
    const onProgress = (update: { channel: string; done: number; total: number }): void => {
      if (!stale && update.channel === channel) {
        setProgress({ done: update.done, total: update.total });
      }
    };
    messenger.thunderule.onProgress.addListener(onProgress);
    messenger.thunderule
      .scanFolders({
        channel,
        folders: [{ accountId: folder.accountId, path: folder.path }],
        top: 400,
      })
      .then((result) => {
        if (!stale) {
          setScan(result);
        }
      })
      .catch((reason: unknown) => {
        if (!stale) {
          setError(errorText(reason));
        }
      })
      .finally(() => messenger.thunderule.onProgress.removeListener(onProgress));
    return () => {
      stale = true;
      messenger.thunderule.onProgress.removeListener(onProgress);
    };
  }, [folder?.accountId, folder?.path, version]);

  const groups = useMemo(
    () =>
      scan
        ? buildGroups(scan, grouping, protection)
            .filter((group) => group.count >= MIN_GROUP)
            .slice(0, MAX_ROWS)
        : [],
    [scan, grouping, protection.join('\n')]
  );
  const largest = groups[0]?.count ?? 1;
  const sortable = scan
    ? scan.senders
        .filter((sender) => sender.count >= MIN_GROUP)
        .reduce((sum, sender) => sum + sender.count, 0)
    : 0;
  const sortableGroups = scan
    ? scan.senders.filter((sender) => sender.count >= MIN_GROUP).length
    : 0;
  const movedTotal = [...done.values()].reduce((sum, entry) => sum + entry.moved, 0);
  const folderName = folder?.name ?? '';

  return (
    <div class="page clean">
      <header class="page__head">
        <div>
          <h1>{t('navCleanup')}</h1>
          <p class="page__sub">{t('cleanSubtitle')}</p>
        </div>
        <div class="clean__head-tools">
          <div class="clean__folder">
            <FolderSelect
              label={t('cleanFolder')}
              accountId={accountId}
              value={folder}
              onChange={setFolder}
            />
          </div>
          <button
            type="button"
            class="btn"
            disabled={!folder || (!scan && !error)}
            onClick={() => setVersion(version + 1)}
          >
            <Icon name="refresh" />
            {t('cleanRescan')}
          </button>
        </div>
      </header>

      {!settings.value.welcomeDismissed && (
        <Notice
          tone="info"
          actions={
            <button
              type="button"
              class="btn btn--small"
              onClick={() => void updateSettings({ welcomeDismissed: true })}
            >
              {t('understood')}
            </button>
          }
        >
          <p>
            <strong>{t('welcomeTitle')}</strong>
          </p>
          <ol>
            <li>{t('welcomeStep1')}</li>
            <li>{t('welcomeStep2')}</li>
            <li>{t('welcomeStep3')}</li>
          </ol>
          <p>{t('welcomeTrust')}</p>
        </Notice>
      )}

      {!account && <Notice tone="warn">{t('noAccountWithRules')}</Notice>}
      {error && (
        <Notice
          tone="danger"
          actions={
            <button type="button" class="btn btn--small" onClick={() => setVersion(version + 1)}>
              {t('retry')}
            </button>
          }
        >
          {error}
        </Notice>
      )}

      {folder && !scan && !error && (
        <div class="clean__scanning">
          <div
            class="clean__bar"
            role="progressbar"
            aria-label={t('cleanScanning', { folder: folderName })}
            aria-valuemin={0}
            aria-valuemax={progress?.total ?? 100}
            aria-valuenow={progress?.done ?? 0}
          >
            <div
              style={{
                transform: `scaleX(${progress?.total ? Math.max(0.04, progress.done / progress.total) : 0.04})`,
              }}
            />
          </div>
          <p class="muted">
            {progress
              ? t('cleanScanningProgress', {
                  folder: folderName,
                  done: progress.done,
                  total: progress.total,
                })
              : t('cleanScanning', { folder: folderName })}
          </p>
        </div>
      )}

      {scan && scan.total === 0 && (
        <EmptyState title={t('cleanEmptyFolder', { folder: folderName })} />
      )}

      {scan && scan.total > 0 && (
        <>
          <section class="clean__summary" aria-live="polite">
            <p class="clean__headline">
              <strong>
                {t('cleanHeadline', { folder: folderName, count: scan.total - movedTotal })}
              </strong>{' '}
              {movedTotal > 0
                ? ''
                : sortableGroups > 0
                  ? t('cleanHeadlineSortable', {
                      count: formatNumber(sortable),
                      groups: formatNumber(sortableGroups),
                      share: formatPercent(sortable, scan.total),
                    })
                  : t('cleanHeadlineNone')}
            </p>
            {movedTotal > 0 && (
              <p class="clean__session">
                <Icon name="check" size={14} />
                {plural('cleanSession', movedTotal)}
              </p>
            )}
          </section>

          <div class="toolbar">
            <div class="segmented" role="group" aria-label={t('cleanGroupBy')}>
              {(['sender', 'domain', 'tag'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={grouping === option}
                  onClick={() => {
                    setGrouping(option);
                    setOpen(null);
                  }}
                >
                  {t(`cleanBy_${option}`)}
                </button>
              ))}
            </div>
            <span class="toolbar__spacer" />
            <span class="muted">{t('cleanThreshold', { count: MIN_GROUP })}</span>
          </div>

          {!groups.length && (
            <EmptyState title={t('cleanNoGroups')}>
              {t('cleanNoGroupsBody', { count: MIN_GROUP })}
            </EmptyState>
          )}

          {groups.length > 0 && (
            <ul class="clean-list">
              {groups.map((group) => {
                const finished = done.get(group.key);
                if (finished) {
                  return (
                    <li key={group.key} class="clean-row clean-row--done">
                      <Icon name="check" />
                      <span class="clean-row__done">
                        <code>{group.label}</code>{' '}
                        {plural('cleanDone', finished.moved, { folder: finished.folder })}
                        {finished.ruleName ? ` ${t('cleanDoneSaved')}` : ''}
                      </span>
                      <button
                        type="button"
                        class="btn btn--small"
                        aria-label={`${t('undo')}: ${group.label}`}
                        onClick={() =>
                          void undoRun(finished.runId, finished.ruleName ?? undefined)
                            .then(() => {
                              const next = new Map(done);
                              next.delete(group.key);
                              setDone(next);
                            })
                            .catch(reportError)
                        }
                      >
                        {t('undo')}
                      </button>
                    </li>
                  );
                }
                const isOpen = open === group.key;
                return (
                  <li key={group.key} class={`clean-row${isOpen ? ' is-open' : ''}`}>
                    <div class="clean-row__main">
                      <div class="clean-row__name">
                        <code title={group.label}>{group.label}</code>
                        <span class="muted" title={group.detail}>
                          {group.detail}
                        </span>
                      </div>
                      <div class="clean-row__amount">
                        <div class="clean-row__bar" aria-hidden="true">
                          <div
                            style={{ width: `${Math.max(2, (group.count / largest) * 100)}%` }}
                          />
                        </div>
                        <b>{formatNumber(group.count)}</b>
                      </div>
                      <div class="clean-row__unread">
                        {group.unread > 0
                          ? t('cleanUnread', {
                              count: formatNumber(group.unread),
                              share: formatPercent(group.unread, group.count),
                            })
                          : t('cleanAllRead')}
                      </div>
                      <div class="clean-row__period">
                        {t('cleanPeriod', {
                          from: formatMonth(group.oldest),
                          to: formatMonth(group.newest),
                        })}
                      </div>
                      <div class="clean-row__badges">
                        {group.protectedSender && (
                          <Badge tone="ok" icon="shield">
                            {t('cleanProtected')}
                          </Badge>
                        )}
                        {group.known && !group.protectedSender && (
                          <Badge tone="info" title={t('cleanKnownTitle')}>
                            {t('cleanKnown')}
                          </Badge>
                        )}
                      </div>
                      <div class="clean-row__actions">
                        {group.protectedSender ? (
                          <span class="muted">{t('cleanStays')}</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              class="btn btn--small"
                              aria-expanded={isOpen}
                              aria-label={`${group.known ? t('cleanReview') : t('cleanSort')} ${group.label}`}
                              onClick={() => setOpen(isOpen ? null : group.key)}
                            >
                              {group.known ? t('cleanReview') : t('cleanSort')}
                            </button>
                            {group.protectEntry && (
                              <button
                                type="button"
                                class="btn btn--small btn--ghost"
                                title={t('cleanProtectTitle')}
                                aria-label={`${t('cleanProtect')}: ${group.label}`}
                                onClick={() =>
                                  void protectSender(accountId, group.protectEntry!).catch(
                                    reportError
                                  )
                                }
                              >
                                <Icon name="shield" />
                                {t('cleanProtect')}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    {isOpen && folder && (
                      <GroupDetail
                        group={group}
                        accountId={accountId}
                        folder={folder}
                        onClose={() => setOpen(null)}
                        onDone={(result) => {
                          setDone(new Map(done).set(group.key, result));
                          setOpen(null);
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
