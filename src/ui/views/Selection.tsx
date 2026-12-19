/**
 * "From selection": tick a few messages, see what they have in common,
 * confirm the proposals one by one and turn them into a rule without
 * leaving the page. Selections made in Thunderbird's own message list
 * (context menu, shortcut) arrive here as well.
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  coverageOf,
  findCommonalities,
  suggestFolderName,
  suggestMatchMode,
} from '../../shared/commonality';
import type { Candidate, SampleMessage } from '../../shared/commonality';
import { removesFromFolder } from '../../shared/fields';
import { emptyRule } from '../../shared/model';
import type { Action, ExplainResult, FolderRef, Rule } from '../../shared/model';
import { suggestName, uniqueName } from '../../shared/validate';
import { Icon } from '../components/Icon';
import { usePreview } from '../components/Preview';
import { requestRun } from '../components/RunDialog';
import { EmptyState, IconButton, Kbd, Notice, RuleSentence } from '../components/basics';
import { FolderSelect, VirtualList, authorParts } from '../components/lists';
import { formatListDate, formatNumber, phrases, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { errorText, reportError, saveRule, toast } from '../state/actions';
import { openEditorForDraft } from '../state/navigation';
import { accountById, findFolder, inboxOf, primaryAccount, rulesOf, tagName } from '../state/store';

const MAX_MESSAGES = 20_000;
const MAX_HEADER_FETCH = 40;
const ROW_HEIGHT = 32;

interface PendingSelection {
  ids: number[];
  folder?: { accountId: string; path: string };
  at: number;
}

type QuickAction = 'move' | 'markRead' | 'star';

function candidateLabel(candidate: Candidate): string {
  return t(`cand_${candidate.kind}` as MessageKey, {
    value: candidate.kind === 'list' && candidate.label ? candidate.label : candidate.value,
  });
}

/** Loads a folder's messages page by page; newest first. */
function useFolderMessages(
  folder: FolderRef | null,
  version: number
): {
  messages: MessageHeader[];
  loading: boolean;
  error: string | null;
  truncated: boolean;
} {
  const [state, setState] = useState<{
    messages: MessageHeader[];
    loading: boolean;
    error: string | null;
    truncated: boolean;
  }>({ messages: [], loading: false, error: null, truncated: false });
  const folderId = folder ? findFolder(folder)?.id : undefined;

  useEffect(() => {
    if (!folderId) {
      setState({ messages: [], loading: false, error: null, truncated: false });
      return;
    }
    let cancelled = false;
    let listId: string | null = null;
    setState({ messages: [], loading: true, error: null, truncated: false });
    void (async () => {
      try {
        const all: MessageHeader[] = [];
        let page = await messenger.messages.list(folderId);
        for (;;) {
          all.push(...page.messages);
          listId = page.id;
          if (cancelled || !listId || all.length >= MAX_MESSAGES) {
            break;
          }
          if (all.length % 1000 < page.messages.length) {
            setState({ messages: [...all], loading: true, error: null, truncated: false });
          }
          page = await messenger.messages.continueList(listId);
        }
        if (cancelled) {
          return;
        }
        all.sort((a, b) => b.date.getTime() - a.date.getTime());
        setState({
          messages: all,
          loading: false,
          error: null,
          truncated: !!listId && all.length >= MAX_MESSAGES,
        });
        if (listId) {
          void messenger.messages.abortList(listId).catch(() => undefined);
        }
      } catch (error) {
        if (!cancelled) {
          setState({ messages: [], loading: false, error: errorText(error), truncated: false });
        }
      }
    })();
    return () => {
      cancelled = true;
      if (listId) {
        void messenger.messages.abortList(listId).catch(() => undefined);
      }
    };
  }, [folderId, version]);

  return state;
}

/** Folder-wide hit count of one proposal, fetched once and cached. */
function FolderHits(props: {
  candidate: Candidate;
  accountId: string;
  folder: FolderRef;
  cache: Map<string, number>;
}): JSX.Element {
  const key = `${props.folder.accountId}\n${props.folder.path}\n${props.candidate.key}`;
  const [count, setCount] = useState<number | null>(props.cache.get(key) ?? null);

  useEffect(() => {
    const known = props.cache.get(key);
    if (known !== undefined) {
      setCount(known);
      return;
    }
    let stale = false;
    setCount(null);
    messenger.thunderule
      .preview({
        channel: `candidate:${props.candidate.key}`,
        accountId: props.accountId,
        rule: {
          ...emptyRule(),
          name: 'candidate',
          terms: props.candidate.terms,
          actions: [{ type: 'markRead' }],
        },
        folders: [{ accountId: props.folder.accountId, path: props.folder.path }],
        limit: 0,
      })
      .then((result) => {
        if (!result.cancelled && !result.warnings.length) {
          props.cache.set(key, result.matched);
        }
        if (!stale && !result.cancelled) {
          setCount(result.warnings.length ? null : result.matched);
        }
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [key]);

  // The slot keeps its width so the row does not jump when the number arrives.
  return (
    <span class="cand__hits" title={t('candFolderHitsTitle')}>
      {count == null ? '–' : t('candFolderHits', { count })}
    </span>
  );
}

export function SelectionView(): JSX.Element {
  const account = primaryAccount.value;
  const [folder, setFolder] = useState<FolderRef | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [cursor, setCursor] = useState(0);
  const [anchor, setAnchor] = useState(0);
  const [fromThunderbird, setFromThunderbird] = useState(0);
  const [headers, setHeaders] = useState<Map<number, Record<string, string[]>>>(new Map());
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'all' | 'any' | null>(null);
  const [actions, setActions] = useState<Set<QuickAction>>(new Set(['move']));
  const [target, setTarget] = useState<FolderRef | null>(null);
  const [explained, setExplained] = useState<ExplainResult | null>(null);
  const [saving, setSaving] = useState(false);
  const hitCache = useRef(new Map<string, number>()).current;

  const accountId = folder?.accountId ?? account?.id ?? '';

  // Start in the inbox, or with what Thunderbird handed over.
  useEffect(() => {
    void (async () => {
      const stored = await messenger.storage.session.get('pendingSelection').catch(() => ({}));
      const pending = (stored as { pendingSelection?: PendingSelection }).pendingSelection;
      if (pending && Date.now() - pending.at < 120_000 && pending.ids.length) {
        await messenger.storage.session.remove('pendingSelection').catch(() => undefined);
        const known = pending.folder ? findFolder(pending.folder) : undefined;
        if (known) {
          setFolder({ accountId: known.accountId, path: known.path, name: known.name });
          setSelected(new Set(pending.ids));
          setFromThunderbird(pending.ids.length);
          return;
        }
      }
      const inbox = account ? inboxOf(account.id) : undefined;
      if (inbox) {
        setFolder({ accountId: inbox.accountId, path: inbox.path, name: inbox.name });
      }
    })();
  }, []);

  const [version, setVersion] = useState(0);
  const loaded = useFolderMessages(folder, version);
  const needle = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      needle
        ? loaded.messages.filter(
            (message) =>
              message.author.toLowerCase().includes(needle) ||
              message.subject.toLowerCase().includes(needle)
          )
        : loaded.messages,
    [loaded.messages, needle]
  );
  const byId = useMemo(
    () => new Map(loaded.messages.map((message) => [message.id, message])),
    [loaded.messages]
  );
  const chosen = useMemo(
    () => [...selected].map((id) => byId.get(id)).filter((m): m is MessageHeader => !!m),
    [selected, byId]
  );

  // Headers (for List-Id) are fetched lazily for the selected messages only.
  useEffect(() => {
    const missing = chosen.filter((message) => !headers.has(message.id)).slice(0, MAX_HEADER_FETCH);
    if (!missing.length) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all(
        missing.map(async (message) => {
          try {
            const full = await messenger.messages.getFull(message.id);
            const lower: Record<string, string[]> = {};
            for (const [name, values] of Object.entries(full.headers ?? {})) {
              lower[name.toLowerCase()] = values;
            }
            return [message.id, lower] as const;
          } catch {
            return [message.id, {}] as const;
          }
        })
      ).then((entries) => {
        if (!cancelled) {
          setHeaders((current) => new Map([...current, ...entries]));
        }
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [chosen, headers]);

  const candidates = useMemo(() => {
    const samples: SampleMessage[] = chosen.map((message) => ({
      id: message.id,
      author: message.author,
      recipients: message.recipients,
      ccList: message.ccList,
      subject: message.subject,
      headers: headers.get(message.id),
    }));
    return findCommonalities(samples, {
      ownAddresses: accountById(accountId)?.addresses ?? [],
    }).filter((candidate) => !dismissed.has(candidate.key));
  }, [chosen, headers, dismissed, accountId]);

  const active = candidates.filter((candidate) => confirmed.has(candidate.key));
  const multiTerm = active.some((candidate) => candidate.terms.length > 1);
  const effectiveMode: 'all' | 'any' = multiTerm
    ? 'all'
    : (mode ?? suggestMatchMode(active, chosen.length));
  const covered = coverageOf(
    active,
    effectiveMode,
    chosen.map((message) => message.id)
  );

  const ruleActions: Action[] = [];
  if (actions.has('move')) {
    ruleActions.push({ type: 'move', folder: target ?? undefined });
  }
  if (actions.has('markRead')) {
    ruleActions.push({ type: 'markRead' });
  }
  if (actions.has('star')) {
    ruleActions.push({ type: 'star' });
  }
  const rule: Rule = {
    ...emptyRule(),
    match: effectiveMode,
    terms: active.flatMap((candidate) => candidate.terms),
    actions: ruleActions,
  };
  const ready =
    active.length > 0 &&
    ruleActions.length > 0 &&
    (!actions.has('move') || (!!target && !target.missing));

  const preview = usePreview({
    channel: 'selection',
    accountId,
    rule: active.length ? { ...rule, name: 'selection' } : null,
    folders: folder ? [folder] : [],
    limit: 5,
  });
  const previewResult = preview.status === 'done' ? preview.result : null;

  // With one message selected, show which existing rules already catch it.
  useEffect(() => {
    setExplained(null);
    const only = chosen.length === 1 ? chosen[0] : undefined;
    if (!only) {
      return;
    }
    let stale = false;
    const fetched = headers.get(only.id);
    if (!fetched) {
      return;
    }
    messenger.thunderule
      .explainMessage({ messageId: only.id, headers: fetched })
      .then((result) => {
        if (!stale) {
          setExplained(result);
        }
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [chosen, headers]);

  const toggleRow = (index: number, range: boolean): void => {
    const next = new Set(selected);
    if (range) {
      for (let i = Math.min(anchor, index); i <= Math.max(anchor, index); i++) {
        const row = rows[i];
        if (row) {
          next.add(row.id);
        }
      }
    } else {
      const row = rows[index];
      if (!row) {
        return;
      }
      if (!next.delete(row.id)) {
        next.add(row.id);
      }
      setAnchor(index);
    }
    setSelected(next);
    setCursor(index);
    setFromThunderbird(0);
  };

  const toggleCandidate = (candidate: Candidate): void => {
    const next = new Set(confirmed);
    if (!next.delete(candidate.key)) {
      next.add(candidate.key);
      if (!target && actions.has('move')) {
        // Offer a folder that already carries a fitting name.
        const name = suggestFolderName([candidate]).toLowerCase();
        const match = accountById(accountId)?.folders.find(
          (candidateFolder) => candidateFolder.name.toLowerCase() === name
        );
        if (match) {
          setTarget({ accountId: match.accountId, path: match.path, name: match.name });
        }
      }
    }
    setConfirmed(next);
  };

  const reset = (): void => {
    setSelected(new Set());
    setConfirmed(new Set());
    setDismissed(new Set());
    setMode(null);
    setFromThunderbird(0);
  };

  const namedRule = (): Rule => ({
    ...rule,
    name: uniqueName(
      suggestName(rule, phrases, { tagName }),
      rulesOf(accountId).map((other) => other.name)
    ),
  });

  /** After a run the folder has changed: forget the selection and read it again. */
  const afterRun = (): void => {
    reset();
    setVersion((current) => current + 1);
  };

  /** Saves the rule; with `apply` the run dialog follows, so existing mail is sorted too. */
  const save = async (apply: boolean): Promise<void> => {
    if (!ready || saving) {
      return;
    }
    setSaving(true);
    try {
      const saved = await saveRule({ accountId, target: null, rule: namedRule() });
      const run = (): void =>
        requestRun({
          accountId,
          rules: [{ ...saved, originalName: saved.name }],
          folders: folder ? [folder] : [],
          once: false,
          newRuleName: saved.name,
          onDone: afterRun,
        });
      if (apply) {
        toast(t('toastRuleSaved', { name: saved.name }), { tone: 'ok' });
        run();
      } else {
        toast(t('toastRuleSaved', { name: saved.name }), {
          tone: 'ok',
          actions: [{ label: t('applyToExisting'), run }],
        });
        reset();
      }
    } catch (error) {
      reportError(error);
    } finally {
      setSaving(false);
    }
  };

  const runOnce = (): void => {
    if (ready && folder) {
      requestRun({
        accountId,
        rules: [namedRule()],
        folders: [folder],
        once: true,
        onDone: afterRun,
      });
    }
  };

  const refine = (): void => {
    void openEditorForDraft(accountId, rule, { previewFolders: folder ? [folder] : [] });
  };

  const onListKey = (event: KeyboardEvent): void => {
    const last = rows.length - 1;
    const move = (to: number, extend: boolean): void => {
      const index = Math.max(0, Math.min(to, last));
      setCursor(index);
      if (extend) {
        toggleRow(index, true);
      }
    };
    if ((event.ctrlKey || event.metaKey) && event.key === 'a') {
      event.preventDefault();
      setSelected(new Set(rows.slice(0, 500).map((row) => row.id)));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void save(true);
      return;
    }
    if (/^[1-9]$/.test(event.key)) {
      const candidate = candidates[Number(event.key) - 1];
      if (candidate) {
        event.preventDefault();
        toggleCandidate(candidate);
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        event.preventDefault();
        move(cursor + 1, event.shiftKey);
        break;
      case 'ArrowUp':
      case 'k':
        event.preventDefault();
        move(cursor - 1, event.shiftKey);
        break;
      case 'PageDown':
        event.preventDefault();
        move(cursor + 15, false);
        break;
      case 'PageUp':
        event.preventDefault();
        move(cursor - 15, false);
        break;
      case 'Home':
        event.preventDefault();
        move(0, false);
        break;
      case 'End':
        event.preventDefault();
        move(last, false);
        break;
      case ' ':
      case 'x':
        event.preventDefault();
        toggleRow(cursor, false);
        break;
      case 'Escape':
        reset();
        break;
    }
  };

  const toggleAction = (action: QuickAction): void => {
    const next = new Set(actions);
    if (!next.delete(action)) {
      next.add(action);
    }
    setActions(next);
  };

  const distinctSenders = new Set(chosen.map((message) => authorParts(message.author).address))
    .size;

  return (
    <div
      class="page sel"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          void save(true);
        }
      }}
    >
      <header class="page__head">
        <div>
          <h1>{t('navSelection')}</h1>
          <p class="page__sub">{t('selSubtitle')}</p>
        </div>
      </header>

      <div class="toolbar">
        <div class="sel__folder">
          <FolderSelect
            label={t('selFolder')}
            accountId={accountId}
            value={folder}
            onChange={(next) => {
              setFolder(next);
              reset();
              setCursor(0);
            }}
          />
        </div>
        <label class="search">
          <Icon name="search" />
          <input
            type="search"
            value={query}
            placeholder={t('selSearch')}
            aria-label={t('selSearch')}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              setCursor(0);
            }}
          />
        </label>
        <span class="toolbar__spacer" />
        <span class="muted" aria-live="polite">
          {fromThunderbird > 0 ? `${plural('selFromThunderbird', fromThunderbird)} · ` : ''}
          {loaded.loading
            ? t('selLoading', { count: loaded.messages.length })
            : plural('selMessageCount', rows.length)}
        </span>
        {selected.size > 0 && (
          <button type="button" class="btn" onClick={reset}>
            {t('clearSelection')}
          </button>
        )}
      </div>

      <div class="sel__body">
        <div class="sel__list">
          {loaded.error && <Notice tone="danger">{loaded.error}</Notice>}
          {loaded.truncated && (
            <Notice tone="info">{t('selTruncated', { count: formatNumber(MAX_MESSAGES) })}</Notice>
          )}
          {!loaded.loading && !loaded.error && !rows.length && (
            <EmptyState title={needle ? t('selNoMatch') : t('selEmptyFolder')} />
          )}
          {rows.length > 0 && (
            <VirtualList
              items={rows}
              rowHeight={ROW_HEIGHT}
              activeIndex={cursor}
              label={t('selListLabel')}
              selectable
              id="sel-row"
              class="sel__vlist"
              onKeyDown={onListKey}
              renderRow={(message, index) => {
                const isSelected = selected.has(message.id);
                const outlier = isSelected && active.length > 0 && !covered.includes(message.id);
                const { name, address } = authorParts(message.author);
                return (
                  <div
                    key={message.id}
                    id={`sel-row-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    aria-posinset={index + 1}
                    aria-setsize={rows.length}
                    class={`sel-row${isSelected ? ' is-selected' : ''}${index === cursor ? ' is-cursor' : ''}${message.read ? '' : ' is-unread'}${outlier ? ' is-outlier' : ''}`}
                    onClick={(event) => toggleRow(index, event.shiftKey)}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      tabIndex={-1}
                      aria-hidden="true"
                      readOnly
                    />
                    <span class="sel-row__dot" aria-hidden="true" />
                    {!message.read && <span class="sr-only">{t('unread')}</span>}
                    <span class="sel-row__from" title={message.author}>
                      {name || address}
                    </span>
                    <span class="sel-row__subject" title={message.subject}>
                      {outlier && (
                        <span class="sel-row__flag">
                          <Icon name="warning" size={12} />
                          {t('selOutlier')}
                        </span>
                      )}
                      {message.subject || t('noSubject')}
                    </span>
                    <span class="sel-row__date">{formatListDate(message.date.getTime())}</span>
                  </div>
                );
              }}
            />
          )}
        </div>

        <aside class="sel__panel" aria-label={t('selPanelLabel')}>
          <div class="sel__panel-scroll">
            <header class="sel__panel-head">
              <h2>{chosen.length ? plural('selChosen', chosen.length) : t('selPanelTitle')}</h2>
              {active.length > 1 && (
                <div class="segmented" role="group" aria-label={t('matchMode')}>
                  <button
                    type="button"
                    aria-pressed={effectiveMode === 'all'}
                    onClick={() => setMode('all')}
                  >
                    {t('selModeAll')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveMode === 'any'}
                    disabled={multiTerm}
                    title={multiTerm ? t('selModeAnyUnavailable') : undefined}
                    onClick={() => setMode('any')}
                  >
                    {t('selModeAny')}
                  </button>
                </div>
              )}
            </header>

            {chosen.length === 0 && (
              <div class="sel__intro">
                <p>{t('selIntro')}</p>
                <ul>
                  <li>
                    <Kbd>{t('keySpace')}</Kbd> {t('selHintSpace')}
                  </li>
                  <li>
                    <Kbd>{t('keyShift')}</Kbd> + <Kbd>↓</Kbd> {t('selHintRange')}
                  </li>
                  <li>
                    <Kbd>1</Kbd> … <Kbd>9</Kbd> {t('selHintNumbers')}
                  </li>
                </ul>
              </div>
            )}
            {chosen.length === 1 && <p class="hint">{t('selOneHint')}</p>}
            {chosen.length > 1 && !candidates.length && (
              <Notice tone="info">{plural('selNothingCommon', chosen.length)}</Notice>
            )}
            {chosen.length > 1 &&
              distinctSenders > 1 &&
              active.length > 0 &&
              covered.length < chosen.length && (
                <Notice tone="warn">
                  {t('selPartial', { covered: covered.length, total: chosen.length })}
                </Notice>
              )}

            <ol class="cand-list">
              {candidates.map((candidate, index) => {
                const on = confirmed.has(candidate.key);
                const full = candidate.covers.length === chosen.length;
                return (
                  <li key={candidate.key} class={`cand${on ? ' is-on' : ''}`}>
                    <button
                      type="button"
                      class="cand__toggle"
                      role="switch"
                      aria-checked={on}
                      onClick={() => toggleCandidate(candidate)}
                    >
                      <span class="cand__check" aria-hidden="true">
                        {on && <Icon name="check" size={12} />}
                      </span>
                      <span class="cand__text">
                        <span class="cand__label">
                          {candidateLabel(candidate)}
                          {candidate.broad && <span class="cand__broad">{t('candBroad')}</span>}
                        </span>
                        <span class="cand__meta">
                          <span class={full ? 'cand__cover is-full' : 'cand__cover'}>
                            {t('candCoverage', {
                              covered: candidate.covers.length,
                              total: chosen.length,
                            })}
                          </span>
                          {folder && (
                            <FolderHits
                              candidate={candidate}
                              accountId={accountId}
                              folder={folder}
                              cache={hitCache}
                            />
                          )}
                        </span>
                      </span>
                      {index < 9 && <Kbd>{index + 1}</Kbd>}
                    </button>
                    <IconButton
                      icon="close"
                      label={t('candDismiss')}
                      onClick={() => {
                        setDismissed(new Set([...dismissed, candidate.key]));
                        const next = new Set(confirmed);
                        next.delete(candidate.key);
                        setConfirmed(next);
                      }}
                    />
                  </li>
                );
              })}
            </ol>
            {dismissed.size > 0 && (
              <button
                type="button"
                class="btn btn--ghost btn--small"
                onClick={() => setDismissed(new Set())}
              >
                {plural('candRestore', dismissed.size)}
              </button>
            )}

            {explained && explained.matches.length > 0 && (
              <section class="sel__explain">
                <h3>{t('selExplainTitle')}</h3>
                <ol>
                  {explained.matches.map((match) => (
                    <li key={match.index} class={match.enabled ? undefined : 'is-off'}>
                      {match.name}
                      {!match.enabled && <span class="muted"> {t('selExplainOff')}</span>}
                      {match.terminal && match.enabled && (
                        <span class="muted"> {t('selExplainTerminal')}</span>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>

          <footer class="sel__foot">
            {active.length === 0 ? (
              <p class="muted">{chosen.length ? t('selFootConfirm') : t('selFootSelect')}</p>
            ) : (
              <>
                <RuleSentence rule={rule} />
                <div class="sel__actions" role="group" aria-label={t('groupThen')}>
                  {(['move', 'markRead', 'star'] as const).map((action) => (
                    <button
                      key={action}
                      type="button"
                      class="chip"
                      aria-pressed={actions.has(action)}
                      onClick={() => toggleAction(action)}
                    >
                      {t(`action_${action}` as MessageKey)}
                    </button>
                  ))}
                </div>
                {actions.has('move') && (
                  <FolderSelect
                    label={t('targetFolder')}
                    accountId={accountId}
                    allowCreate
                    suggestion={suggestFolderName(active)}
                    value={target}
                    onChange={setTarget}
                  />
                )}
                <p class="sel__preview" aria-live="polite">
                  {preview.status === 'loading' && t('previewChecking')}
                  {preview.status === 'error' && preview.message}
                  {previewResult &&
                    (previewResult.warnings.length
                      ? plural('hitsAtLeast', previewResult.matched)
                      : plural('hits', previewResult.matched))}
                  {previewResult && folder
                    ? ` ${t('selInFolder', { folder: folder.name ?? '' })}`
                    : ''}
                </p>
                {previewResult && previewResult.watched > 0 && removesFromFolder(ruleActions) && (
                  <Notice tone="ok" icon="shield">
                    {plural('previewProtectedStay', previewResult.watched)}
                  </Notice>
                )}
                <div class="sel__buttons">
                  <button
                    type="button"
                    class="btn btn--primary"
                    disabled={!ready || saving}
                    title={ready ? undefined : t('selNeedsTarget')}
                    onClick={() => void save(true)}
                  >
                    {t('selSaveApply')}
                  </button>
                  <button
                    type="button"
                    class="btn"
                    disabled={!ready || saving}
                    onClick={() => void save(false)}
                  >
                    {t('selSaveOnly')}
                  </button>
                  <button type="button" class="btn" disabled={!ready} onClick={runOnce}>
                    {t('runOnce')}
                  </button>
                  <button type="button" class="btn btn--ghost" onClick={refine}>
                    {t('selRefine')}
                  </button>
                </div>
              </>
            )}
          </footer>
        </aside>
      </div>
    </div>
  );
}
