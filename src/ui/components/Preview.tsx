/**
 * Live preview: which existing messages would a rule match? Runs the real
 * Thunderbird search on the chosen folders, debounced, and is explicit about
 * anything it could not check. It never shows a bare zero it cannot vouch for.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { removesFromFolder } from '../../shared/fields';
import type { FolderRef, PreviewResult, PreviewWarning, Rule } from '../../shared/model';
import { isProtectionRule } from '../../shared/protection';
import { formatNumber, formatPercent, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { errorText } from '../state/actions';
import { previewRule } from '../state/preview';
import { accountById, protectionEntriesOf } from '../state/store';
import { Notice } from './basics';
import { FolderSelect, MessageRow } from './lists';

export type PreviewState =
  | { status: 'idle' }
  | { status: 'loading'; previous: PreviewResult | null }
  | { status: 'done'; result: PreviewResult }
  | { status: 'error'; message: string };

interface PreviewOptions {
  channel: string;
  accountId: string;
  /** null while the rule is incomplete; the preview then waits. */
  rule: (Rule & { index?: number; originalName?: string }) | null;
  folders: FolderRef[];
  limit?: number;
  debounceMs?: number;
}

/** Runs the preview whenever rule or folders change, cancelling older runs. */
export function usePreview(options: PreviewOptions): PreviewState {
  const { channel, accountId, rule, folders, limit = 200, debounceMs = 250 } = options;
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const last = useRef<PreviewResult | null>(null);
  const ruleKey = rule ? JSON.stringify([rule.match, rule.terms, rule.lock, rule.index]) : '';
  const folderKey = folders.map((folder) => `${folder.accountId}${folder.path}`).join('\n');

  useEffect(() => {
    if (!rule || !folders.length) {
      setState({ status: 'idle' });
      void messenger.thunderule.cancelPreview(channel);
      return;
    }
    let stale = false;
    setState({ status: 'loading', previous: last.current });
    const timer = setTimeout(() => {
      previewRule({
        channel,
        accountId,
        rule,
        folders: folders.map(({ accountId: id, path }) => ({ accountId: id, path })),
        limit,
        watch: protectionEntriesOf(accountId),
      })
        .then((result) => {
          if (!stale && !result.cancelled) {
            last.current = result;
            setState({ status: 'done', result });
          }
        })
        .catch((error: unknown) => {
          if (!stale) {
            setState({ status: 'error', message: errorText(error) });
          }
        });
    }, debounceMs);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [channel, accountId, ruleKey, folderKey, limit, debounceMs]);

  return state;
}

/** Text fragments of positive text conditions, to highlight why a message matches. */
export function needlesOf(rule: Rule): { author: string[]; subject: string[] } {
  const author: string[] = [];
  const subject: string[] = [];
  for (const term of rule.terms) {
    if (typeof term.value !== 'string' || !term.value) {
      continue;
    }
    if (!['contains', 'is', 'beginsWith', 'endsWith'].includes(term.op)) {
      continue;
    }
    if (term.field === 'from' || term.field === 'allAddresses') {
      author.push(term.value);
    } else if (term.field === 'subject') {
      subject.push(term.value);
    }
  }
  return { author, subject };
}

const EARLIER_SAMPLE = 20;

/**
 * For a stored rule: which rules further up would get to the newest matches
 * first and end processing (move, delete, stop)? Checked on a sample, so the
 * user learns that the rule may never see some of the mail the preview lists.
 */
function useEarlierRules(
  state: PreviewState,
  rule: (Rule & { index?: number; originalName?: string }) | null
): { name: string; count: number; sample: number }[] {
  const [earlier, setEarlier] = useState<{ name: string; count: number; sample: number }[]>([]);
  const result = state.status === 'done' ? state.result : null;
  const position = rule?.index;
  const ownName = rule?.originalName;

  useEffect(() => {
    setEarlier([]);
    const sample = result?.messages.slice(0, EARLIER_SAMPLE) ?? [];
    if (position === undefined || !sample.length) {
      return;
    }
    let stale = false;
    void Promise.all(
      sample.map((message) =>
        messenger.thunderule.explainMessage({ messageId: message.id }).catch(() => null)
      )
    ).then((explained) => {
      const counts = new Map<string, number>();
      for (const entry of explained) {
        const first = entry?.matches.find(
          (match) =>
            match.enabled &&
            match.terminal &&
            match.index < position &&
            match.name !== ownName &&
            !isProtectionRule(match)
        );
        if (first) {
          counts.set(first.name, (counts.get(first.name) ?? 0) + 1);
        }
      }
      if (!stale) {
        setEarlier([...counts].map(([name, count]) => ({ name, count, sample: sample.length })));
      }
    });
    return () => {
      stale = true;
    };
  }, [result, position, ownName]);

  return earlier;
}

function warningText(warning: PreviewWarning): string {
  const key = `previewWarn_${warning.code}` as MessageKey;
  return t(key, { folder: warning.folder.name });
}

export function openMessage(messageId: number): void {
  void messenger.messageDisplay.open({ messageId, location: 'tab', active: true }).catch(() => {
    // The message may have been moved or deleted in the meantime.
  });
}

export function PreviewPanel(props: {
  channel: string;
  accountId: string;
  rule: (Rule & { index?: number; originalName?: string }) | null;
  /** The rule as it stands, even when incomplete, for highlighting and warnings. */
  current: Rule;
  /** Conditions left out of the preview because they are not filled in yet. */
  ignoredTerms?: number;
  folders: FolderRef[];
  onFoldersChange: (folders: FolderRef[]) => void;
}): JSX.Element {
  const state = usePreview({
    channel: props.channel,
    accountId: props.accountId,
    rule: props.rule,
    folders: props.folders,
  });
  const account = accountById(props.accountId);
  const allFolders = account?.folders ?? [];
  const everywhere = props.folders.length > 1;
  const result =
    state.status === 'done' ? state.result : state.status === 'loading' ? state.previous : null;
  const loading = state.status === 'loading';
  const needles = needlesOf(props.current);
  const incomplete = !!result && result.warnings.length > 0;
  const removes = removesFromFolder(props.current.actions);
  const earlier = useEarlierRules(state, props.rule);

  return (
    <aside class="preview" aria-label={t('preview')}>
      <header class="preview__head">
        <h2>{t('preview')}</h2>
        <FolderSelect
          label={t('previewFolder')}
          accountId={props.accountId}
          onlyAccount
          value={
            everywhere
              ? { accountId: props.accountId, path: '', name: t('allFolders') }
              : (props.folders[0] ?? null)
          }
          onChange={(folder) => props.onFoldersChange([folder])}
        />
        <label class="check">
          <input
            type="checkbox"
            checked={everywhere}
            onChange={(event) => {
              const first = props.folders[0];
              props.onFoldersChange(
                event.currentTarget.checked
                  ? allFolders.map((folder) => ({
                      accountId: folder.accountId,
                      path: folder.path,
                      name: folder.name,
                    }))
                  : first
                    ? [first]
                    : []
              );
            }}
          />
          {t('allFolders')}
        </label>
      </header>
      <div class={`preview__progress${loading ? ' is-active' : ''}`} aria-hidden="true" />

      <div class="preview__summary" aria-live="polite">
        {state.status === 'idle' && <p class="muted">{t('previewWaiting')}</p>}
        {state.status === 'error' && <Notice tone="danger">{state.message}</Notice>}
        {loading && !result && <p class="muted">{t('previewChecking')}</p>}
        {result && (
          <p class={`preview__count${loading ? ' is-stale' : ''}`}>
            <strong>
              {incomplete ? plural('hitsAtLeast', result.matched) : plural('hits', result.matched)}
            </strong>
            <span class="muted">
              {t('previewOfChecked', {
                count: result.scanned,
                share: formatPercent(result.matched, result.scanned),
              })}
            </span>
          </p>
        )}
      </div>

      {result && incomplete && (
        <Notice tone="warn">
          <p>{t('previewIncomplete')}</p>
          <ul>
            {result.warnings.map((warning, i) => (
              <li key={i}>{warningText(warning)}</li>
            ))}
          </ul>
        </Notice>
      )}
      {!!props.ignoredTerms && state.status !== 'idle' && (
        <p class="hint">{plural('previewIgnored', props.ignoredTerms)}</p>
      )}
      {earlier.map((entry) => (
        <Notice key={entry.name} tone="info">
          {t('previewEarlier', { count: entry.count, sample: entry.sample, name: entry.name })}
        </Notice>
      ))}
      {result && result.watched > 0 && (
        <Notice tone="ok" icon="shield">
          {removes
            ? plural('previewProtectedStay', result.watched)
            : plural('previewProtected', result.watched)}
        </Notice>
      )}
      {result && !incomplete && result.matched === 0 && state.status === 'done' && (
        <p class="preview__none">{t('previewNone', { count: formatNumber(result.scanned) })}</p>
      )}

      {result && result.messages.length > 0 && (
        <div class={`preview__list${loading ? ' is-stale' : ''}`}>
          {result.messages.map((message) => (
            <MessageRow
              key={message.id}
              message={message}
              showFolder={everywhere}
              needles={needles}
              onOpen={() => openMessage(message.id)}
            />
          ))}
          {result.truncated && (
            <p class="preview__more muted">
              {t('previewShowing', {
                shown: result.messages.length,
                count: result.matched,
              })}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
