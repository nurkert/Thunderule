/**
 * Rule history: what was created, changed or deleted through Thunderule,
 * with the rule as it was before, and a way to take a change back.
 */
import type { JSX } from 'preact';
import { Badge, EmptyState, RuleSentence } from '../components/basics';
import { formatDateTime, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { reportError, revertHistory } from '../state/actions';
import { accountById, history, visibleAccounts } from '../state/store';

export function RuleHistory(): JSX.Element {
  const accountIds = new Set(visibleAccounts.value.map((account) => account.id));
  const entries = history.value.filter((entry) => accountIds.has(entry.accountId));
  const several = accountIds.size > 1;

  return (
    <section class="group hist" aria-labelledby="hist-head">
      <div class="group__head">
        <h2 id="hist-head">{t('histTitle')}</h2>
      </div>
      <p class="hint">{t('histIntro')}</p>
      {!entries.length && <EmptyState title={t('histEmptyTitle')}>{t('histEmptyBody')}</EmptyState>}
      {entries.length > 0 && (
        <ul class="hist-list">
          {entries.map((entry) => {
            const shown = entry.after ?? entry.before;
            return (
              <li key={entry.id} class="hist-row">
                <div class="hist-row__head">
                  <Badge
                    tone={
                      entry.kind === 'deleted' ? 'danger' : entry.kind === 'created' ? 'ok' : 'info'
                    }
                  >
                    {t(`histKind_${entry.kind}` as MessageKey)}
                  </Badge>
                  <strong>{entry.name}</strong>
                  <span class="muted">
                    {formatDateTime(entry.time)}
                    {several ? ` · ${accountById(entry.accountId)?.name ?? ''}` : ''}
                  </span>
                </div>
                {entry.kind === 'changed' && entry.before && (
                  <div class="hist-row__before">
                    <span class="muted">{t('histBefore')}</span>
                    <RuleSentence rule={entry.before} />
                  </div>
                )}
                {shown && (
                  <div class="hist-row__after">
                    {entry.kind === 'changed' && <span class="muted">{t('histAfter')}</span>}
                    <RuleSentence rule={shown} />
                  </div>
                )}
                {entry.before &&
                  (entry.reverted ? (
                    <span class="muted hist-row__action">{t('histReverted')}</span>
                  ) : (
                    <button
                      type="button"
                      class="btn btn--small hist-row__action"
                      aria-label={`${t(entry.kind === 'deleted' ? 'histRestore' : 'histRevert')}: ${entry.name}`}
                      onClick={() => void revertHistory(entry.id).catch(reportError)}
                    >
                      {t(entry.kind === 'deleted' ? 'histRestore' : 'histRevert')}
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
