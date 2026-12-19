/**
 * "Run now" confirmation. Before anything is moved, it dry-runs the rules on
 * the chosen folder and states the exact number of affected messages, shows
 * examples and names every caveat. Nothing runs without this step.
 */
import type { JSX } from 'preact';
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { FolderRef, Rule } from '../../shared/model';
import { formatNumber, plural, t } from '../i18n';
import { UNDO_LIMIT, errorText, executeRun, planRun, reportError } from '../state/actions';
import type { RunPlan } from '../state/actions';
import { inboxOf } from '../state/store';
import type { RunRecord } from '../state/store';
import { Notice, RuleSentence, restoreFocus } from './basics';
import { FolderSelect, MessageRow } from './lists';

export interface RunRequest {
  accountId: string;
  rules: (Rule & { index?: number; originalName?: string })[];
  folders?: FolderRef[];
  /** The rules are not saved ("run once"). */
  once: boolean;
  /** A rule saved just before this run; undoing the run offers to delete it. */
  newRuleName?: string;
  onDone?: (record: RunRecord) => void;
}

const request = signal<RunRequest | null>(null);

export function requestRun(next: RunRequest): void {
  request.value = next;
}

/** What the run does to matching mail, in the order of how much it matters. */
function effectOf(rules: Rule[]): { kind: 'delete' | 'move' | 'other'; folder: string } {
  const actions = rules.flatMap((rule) => rule.actions);
  if (actions.some((action) => action.type === 'delete')) {
    return { kind: 'delete', folder: '' };
  }
  const move = actions.find((action) => action.type === 'move');
  if (move) {
    return { kind: 'move', folder: move.folder?.name || move.folder?.path || '' };
  }
  return { kind: 'other', folder: '' };
}

export function RunDialogHost(): JSX.Element | null {
  const current = request.value;
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [folder, setFolder] = useState<FolderRef | null>(null);
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!current) {
      return;
    }
    const inbox = inboxOf(current.accountId);
    setFolder(
      current.folders?.[0] ??
        (inbox ? { accountId: inbox.accountId, path: inbox.path, name: inbox.name } : null)
    );
    setRunning(false);
    if (ref.current && !ref.current.open) {
      opener.current = document.activeElement as HTMLElement | null;
      ref.current.showModal();
    }
  }, [current]);

  useEffect(() => {
    if (!current || !folder) {
      return;
    }
    let cancelled = false;
    setPlan(null);
    setError(null);
    setArmed(false);
    planRun(current.accountId, current.rules, [folder], current.once)
      .then((next) => {
        if (!cancelled) {
          setPlan(next);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(errorText(reason));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [current, folder]);

  const effect = current ? effectOf(current.rules) : null;
  const affected = plan ? plan.matched - plan.watched : 0;
  const cautious = effect?.kind === 'delete' || affected >= 500;

  useEffect(() => {
    if (!plan) {
      return;
    }
    // Large or destructive runs: no reflex confirmation.
    const timer = setTimeout(() => setArmed(true), cautious ? 1000 : 0);
    return () => clearTimeout(timer);
  }, [plan, cautious]);

  if (!current || !effect) {
    return null;
  }

  const close = (): void => {
    request.value = null;
    restoreFocus(opener.current);
  };

  const run = async (): Promise<void> => {
    if (!plan) {
      return;
    }
    setRunning(true);
    try {
      const record = await executeRun({ ...plan, newRuleName: current.newRuleName });
      current.onDone?.(record);
      close();
    } catch (reason) {
      reportError(reason);
      setRunning(false);
    }
  };

  let title = t('runTitleLoading');
  let confirmLabel = t('runConfirmOther');
  if (plan) {
    if (affected === 0) {
      title = t('runTitleNone');
    } else if (effect.kind === 'delete') {
      title = plural('runTitleDelete', affected);
      confirmLabel = plural('runConfirmDelete', affected);
    } else if (effect.kind === 'move') {
      title = plural('runTitleMove', affected, { folder: effect.folder });
      confirmLabel = plural('runConfirmMove', affected);
    } else {
      title = plural('runTitleOther', affected);
      confirmLabel = plural('runConfirmOther_n', affected);
    }
  }

  return (
    <dialog
      ref={ref}
      class="dialog dialog--wide"
      aria-labelledby="run-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!running) {
          close();
        }
      }}
    >
      <p class="dialog__eyebrow">{current.once ? t('runOnceEyebrow') : t('runNowEyebrow')}</p>
      <h2 id="run-title" aria-live="polite">
        {title}
      </h2>

      <div class="dialog__body">
        <div class="run__folder">
          <label for="run-folder">{t('runFolderLabel')}</label>
          <FolderSelect
            id="run-folder"
            label={t('runFolderLabel')}
            accountId={current.accountId}
            value={folder}
            onChange={setFolder}
          />
        </div>

        {current.rules.map((rule, i) => {
          const preview = plan?.previews[i];
          return (
            <section key={i} class="run__rule">
              {current.rules.length > 1 && <h3>{rule.name}</h3>}
              <RuleSentence rule={rule} />
              {preview && preview.matched > 0 && (
                <div class="run__samples">
                  <p class="run__samples-title">
                    {preview.matched > preview.messages.length
                      ? t('runSamplesOf', {
                          shown: preview.messages.length,
                          count: preview.matched,
                        })
                      : plural('hits', preview.matched)}
                  </p>
                  {preview.messages.map((message) => (
                    <MessageRow key={message.id} message={message} />
                  ))}
                </div>
              )}
            </section>
          );
        })}

        {error && <Notice tone="danger">{error}</Notice>}
        {plan && plan.watched > 0 && (
          <Notice tone="ok" icon="shield">
            {plural('runProtected', plan.watched)}
          </Notice>
        )}
        {plan?.incomplete && <Notice tone="warn">{t('runIncomplete')}</Notice>}
        {effect.kind === 'delete' && <Notice tone="danger">{t('runDeleteWarning')}</Notice>}
        {current.once && <Notice tone="info">{t('runOnceNote')}</Notice>}
        {plan && affected > 0 && effect.kind === 'move' && (
          <p class="dialog__hint">{t('runUndoHint')}</p>
        )}
        {plan && affected > 0 && effect.kind === 'other' && (
          <p class="dialog__hint">{t('runNoUndoHint')}</p>
        )}
        {plan && affected > UNDO_LIMIT && effect.kind === 'move' && (
          <Notice tone="warn">{t('runUndoLimit', { count: UNDO_LIMIT })}</Notice>
        )}
      </div>

      <div class="dialog__actions">
        <button type="button" class="btn" autofocus disabled={running} onClick={close}>
          {effect.kind === 'delete' ? t('dontDelete') : t('cancel')}
        </button>
        <button
          type="button"
          class={`btn ${effect.kind === 'delete' ? 'btn--danger' : 'btn--primary'}`}
          disabled={!plan || affected === 0 || !armed || running}
          onClick={() => void run()}
        >
          {running ? t('runRunning', { count: formatNumber(affected) }) : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
