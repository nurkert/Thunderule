/**
 * The application shell: navigation with the account switch, the view
 * header and the hosts for toasts and dialogs.
 */
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { Icon } from './components/Icon';
import type { IconName } from './components/Icon';
import { RunDialogHost } from './components/RunDialog';
import { ConfirmHost, Notice, ToastHost } from './components/basics';
import { t } from './i18n';
import type { MessageKey } from './i18n';
import { selectAccount } from './state/actions';
import { navigate, openEditorForDraft, route } from './state/navigation';
import type { View } from './state/navigation';
import {
  ALL_ACCOUNTS,
  accounts,
  announcement,
  currentAccountId,
  fatalError,
  filterAccounts,
  primaryAccount,
  ready,
  rulesByAccount,
} from './state/store';
import { CleanupView } from './views/Cleanup';
import { EditorView } from './views/Editor';
import { LogView } from './views/Log';
import { RulesView } from './views/Rules';
import { SelectionView } from './views/Selection';
import { SettingsView } from './views/Settings';

const NAV: { view: View; icon: IconName; label: MessageKey; hint: MessageKey }[] = [
  { view: 'cleanup', icon: 'cleanup', label: 'navCleanup', hint: 'navCleanupHint' },
  { view: 'rules', icon: 'rules', label: 'navRules', hint: 'navRulesHint' },
  { view: 'selection', icon: 'selection', label: 'navSelection', hint: 'navSelectionHint' },
  { view: 'log', icon: 'log', label: 'navLog', hint: 'navLogHint' },
  { view: 'settings', icon: 'settings', label: 'navSettings', hint: 'navSettingsHint' },
];

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return (
    !!element &&
    (element.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ||
      !!element.closest('dialog'))
  );
}

export function newRule(): void {
  const account = primaryAccount.value;
  if (account) {
    void openEditorForDraft(account.id);
  }
}

function AccountSwitch(): JSX.Element {
  const usable = filterAccounts.value;
  return (
    <label class="acct">
      <span class="acct__label">{t('account')}</span>
      <span class="acct__control">
        <Icon name="account" />
        <select
          value={currentAccountId.value}
          onChange={(event) => selectAccount(event.currentTarget.value)}
          aria-label={t('account')}
        >
          {usable.length !== 1 && <option value={ALL_ACCOUNTS}>{t('allAccounts')}</option>}
          {accounts.value.map((account) => {
            const supported = rulesByAccount.value[account.id]?.capabilities?.canHaveFilters;
            return (
              <option key={account.id} value={account.id} disabled={!supported}>
                {account.name}
                {supported ? '' : ` (${t('accountNoRules')})`}
              </option>
            );
          })}
        </select>
        <Icon name="chevronDown" size={14} />
      </span>
    </label>
  );
}

function View(): JSX.Element {
  switch (route.value) {
    case 'cleanup':
      return <CleanupView />;
    case 'selection':
      return <SelectionView />;
    case 'log':
      return <LogView />;
    case 'settings':
      return <SettingsView />;
    case 'editor':
      return <EditorView />;
    default:
      return <RulesView />;
  }
}

export function App(): JSX.Element {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-5]$/.test(event.key)) {
        event.preventDefault();
        void navigate(NAV[Number(event.key) - 1]!.view);
        return;
      }
      if (isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const element = event.target as HTMLElement;
      const inList = element === document.body || !!element.closest('.rule-list, .vlist, #main');
      if (
        event.key === 'n' &&
        inList &&
        !element.closest('button, a') &&
        route.value !== 'editor'
      ) {
        event.preventDefault();
        newRule();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const current = route.value;
  const active = current === 'editor' ? 'rules' : current;

  return (
    <div class="app">
      <nav class="nav" aria-label={t('navLabel')}>
        <div class="brand">
          <img src="../icons/icon.svg" alt="" width="24" height="24" />
          <span class="brand__name">
            Thunde<span>rule</span>
          </span>
        </div>
        <AccountSwitch />
        <ul class="nav__list">
          {NAV.map((item, index) => (
            <li key={item.view} class={item.view === 'settings' ? 'nav__last' : undefined}>
              <button
                type="button"
                class="nav__item"
                aria-current={active === item.view ? 'page' : undefined}
                aria-label={t(item.label)}
                title={`${t(item.hint)} (Alt+${index + 1})`}
                onClick={() => void navigate(item.view)}
              >
                <Icon name={item.icon} size={18} />
                <span>{t(item.label)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p class="nav__trust">
          <Icon name="shield" size={14} />
          {t('trustLine')}
        </p>
      </nav>

      <main class="main" id="main">
        {fatalError.value ? (
          <div class="page">
            <Notice tone="danger">{fatalError.value}</Notice>
          </div>
        ) : ready.value ? (
          <View />
        ) : (
          <div class="page page--loading" aria-busy="true">
            <p class="muted">{t('loading')}</p>
          </div>
        )}
      </main>

      <ToastHost />
      <ConfirmHost />
      <RunDialogHost />
      <div class="sr-only" role="status" aria-live="polite">
        {announcement.value}
      </div>
    </div>
  );
}
