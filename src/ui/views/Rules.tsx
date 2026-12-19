/**
 * The rule list: every filter of the account in execution order, each
 * explained in one sentence, with search, filters, bulk actions, reordering
 * by drag and drop or keyboard, and "run now".
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { daysLeft, toIsoDate } from '../../shared/expiry';
import { segmentsToText } from '../../shared/describe';
import type { StoredRule } from '../../shared/model';
import { projectNames } from '../../shared/labels';
import { isProtectedAuthor, isProtectionRule } from '../../shared/protection';
import { TEMPLATE_IDS, buildTemplate, templateAvailable } from '../../shared/templates';
import type { TemplateId } from '../../shared/templates';
import { newRule } from '../App';
import { Icon } from '../components/Icon';
import { requestRun } from '../components/RunDialog';
import {
  Badge,
  EmptyState,
  MenuButton,
  Notice,
  RuleSentence,
  Switch,
  confirm,
  describe,
} from '../components/basics';
import type { MenuItem } from '../components/basics';
import { formatIsoDate, formatNumber, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import {
  announce,
  copyRuleToAccount,
  deleteRules,
  duplicateRule,
  moveRule,
  reportError,
  setLogging,
  setProjectEnabled,
  setRulesEnabled,
  updateSettings,
} from '../state/actions';
import { navigate, openEditorForDraft, openEditorForRule } from '../state/navigation';
import {
  ALL_ACCOUNTS,
  currentAccountId,
  expiryOf,
  filterAccounts,
  hitStats,
  hitsOf,
  primaryAccount,
  projectOf,
  projects,
  protectionEntriesOf,
  rulesByAccount,
  settings,
  visibleAccounts,
} from '../state/store';
import type { AccountInfo } from '../state/store';

type FilterId = 'active' | 'disabled' | 'temporary' | 'broken' | 'neverHit';
const FILTERS: { id: FilterId; label: MessageKey }[] = [
  { id: 'active', label: 'filterActive' },
  { id: 'disabled', label: 'filterDisabled' },
  { id: 'temporary', label: 'filterTemporary' },
  { id: 'broken', label: 'filterBroken' },
  { id: 'neverHit', label: 'filterNeverHit' },
];

const keyOf = (rule: StoredRule): string => `${rule.accountId}\n${rule.name}`;

function isBroken(rule: StoredRule): boolean {
  return rule.actions.some((action) => action.folder?.missing);
}

function isManualOnly(rule: StoredRule): boolean {
  const { triggers } = rule;
  return (
    triggers.incoming === 'off' && !triggers.periodic && !triggers.archive && !triggers.afterSend
  );
}

function matchesFilter(rule: StoredRule, filter: FilterId): boolean {
  switch (filter) {
    case 'active':
      return rule.enabled;
    case 'disabled':
      return !rule.enabled;
    case 'temporary':
      return !!expiryOf(rule.accountId, rule.name);
    case 'broken':
      return isBroken(rule);
    case 'neverHit':
      // Only meaningful where Thunderbird's filter log is switched on.
      return (
        !isProtectionRule(rule) &&
        !!hitStats.value[rule.accountId] &&
        !hitsOf(rule.accountId, rule.name)
      );
  }
}

interface RowProps {
  rule: StoredRule;
  total: number;
  selected: boolean;
  focused: boolean;
  sortable: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onFocus: () => void;
  onSelect: (range: boolean) => void;
  onDragStart: () => void;
  onDragOver: (after: boolean) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

function RuleRow(props: RowProps): JSX.Element {
  const { rule } = props;
  const ref = useRef<HTMLLIElement>(null);
  const [grabbed, setGrabbed] = useState(false);
  const protection = isProtectionRule(rule);
  const broken = isBroken(rule);
  const expiry = expiryOf(rule.accountId, rule.name);
  const hits = hitsOf(rule.accountId, rule.name);
  const logging = !!hitStats.value[rule.accountId];
  const others = filterAccounts.value.filter((account) => account.id !== rule.accountId);

  useEffect(() => {
    if (props.focused && document.activeElement !== ref.current) {
      // Keep keyboard focus on the row the user is navigating.
      if (ref.current?.parentElement?.contains(document.activeElement)) {
        ref.current.focus();
      }
    }
  }, [props.focused]);

  const edit = (): void => {
    if (protection) {
      void navigate('settings');
    } else {
      void openEditorForRule(rule.accountId, rule);
    }
  };

  const items: MenuItem[] = [
    { label: protection ? t('editProtection') : t('edit'), icon: 'edit', run: edit },
    {
      label: t('duplicate'),
      icon: 'copy',
      disabled: protection || !!rule.lock,
      run: () => void duplicateRule(rule.accountId, rule).catch(reportError),
    },
    {
      label: t('runNow'),
      icon: 'play',
      disabled: protection,
      run: () =>
        requestRun({
          accountId: rule.accountId,
          rules: [{ ...rule, originalName: rule.name }],
          once: false,
        }),
    },
    ...others.map((account) => ({
      label: t('copyToAccount', { account: account.name }),
      icon: 'copy' as const,
      disabled: protection || !!rule.lock,
      run: () => void copyRuleToAccount(rule, account.id).catch(reportError),
    })),
    {
      label: t('delete'),
      icon: 'trash',
      danger: true,
      separated: true,
      disabled: protection,
      run: () => void removeRules([rule]),
    },
  ];

  let expiryBadge: JSX.Element | null = null;
  if (expiry) {
    const left = daysLeft(expiry.until, toIsoDate(new Date()));
    expiryBadge = (
      <Badge
        tone={left <= 3 ? 'warn' : 'info'}
        icon="clock"
        title={expiry.then === 'delete' ? t('expiryThenDelete') : t('expiryThenDisable')}
      >
        {left < 0
          ? t('expired')
          : t(expiry.then === 'delete' ? 'expiresOnDelete' : 'expiresOnDisable', {
              date: formatIsoDate(expiry.until),
            })}
      </Badge>
    );
  }

  const project = projectOf(rule.accountId, rule.name);
  const state = broken ? 'broken' : rule.enabled ? 'on' : 'off';
  // One tab stop per list: the controls of a row are reachable once the row has focus.
  const inner = props.focused ? 0 : -1;
  return (
    <li
      ref={ref}
      class={`rule${props.dropBefore ? ' rule--drop-before' : ''}${props.dropAfter ? ' rule--drop-after' : ''}`}
      data-state={state}
      data-off={rule.enabled ? undefined : ''}
      data-key={keyOf(rule)}
      tabIndex={props.focused ? 0 : -1}
      data-selected={props.selected ? '' : undefined}
      draggable={grabbed && props.sortable}
      onFocusIn={props.onFocus}
      onDblClick={edit}
      onDragStart={(event) => {
        event.dataTransfer?.setData('text/plain', rule.name);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
        }
        props.onDragStart();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        props.onDragOver(event.clientY > rect.top + rect.height / 2);
      }}
      onDrop={(event) => {
        event.preventDefault();
        props.onDrop();
      }}
      onDragEnd={() => {
        setGrabbed(false);
        props.onDragEnd();
      }}
    >
      <input
        type="checkbox"
        class="rule__check"
        tabIndex={inner}
        checked={props.selected}
        aria-label={t('selectRule', { name: rule.name })}
        onClick={(event) => {
          event.stopPropagation();
          props.onSelect(event.shiftKey);
        }}
      />
      <span
        class={`rule__grip${props.sortable && !protection ? '' : ' is-disabled'}`}
        title={
          props.sortable && !protection
            ? t('dragToReorder', { position: rule.index + 1, total: props.total })
            : t('reorderUnavailable')
        }
        onPointerDown={() => setGrabbed(props.sortable && !protection)}
        onPointerUp={() => setGrabbed(false)}
      >
        <Icon name="grip" />
        <span class="rule__position">{rule.index + 1}</span>
      </span>
      <Switch
        checked={rule.enabled}
        label={`${rule.enabled ? t('ruleIsOn') : t('ruleIsOff')}: ${rule.name}`}
        tabIndex={inner}
        onChange={(enabled) =>
          void setRulesEnabled(rule.accountId, [rule], enabled).catch(reportError)
        }
      />
      <div class="rule__main">
        <button type="button" class="rule__name" tabIndex={inner} title={rule.name} onClick={edit}>
          {protection ? t('protectionRuleName') : rule.name}
        </button>
        <RuleSentence rule={rule} maxTerms={protection ? 3 : 2} class="rule__sentence" />
      </div>
      <div class="rule__badges">
        {broken && (
          <Badge tone="danger" icon="warning">
            {t('badgeBroken')}
          </Badge>
        )}
        {protection && (
          <Badge tone="ok" icon="shield">
            {t('badgeProtection')}
          </Badge>
        )}
        {project && <Badge tone="info">{project}</Badge>}
        {expiryBadge}
        {(rule.parts?.length ?? 1) > 1 && (
          <Badge tone="outline" title={t('badgeAlternativesTitle', { count: rule.parts!.length })}>
            {plural('badgeAlternatives', rule.parts!.length)}
          </Badge>
        )}
        {rule.lock && (
          <Badge tone="outline" title={t(`lock_${rule.lock}` as MessageKey)}>
            {t('badgeLocked')}
          </Badge>
        )}
        {!protection && isManualOnly(rule) && <Badge tone="outline">{t('badgeManual')}</Badge>}
        {!protection && rule.actions.some((action) => action.type === 'stop') && (
          <Badge tone="outline" icon="stop">
            {t('badgeStops')}
          </Badge>
        )}
      </div>
      <div class="rule__hits" title={logging ? t('hitsTitle') : t('hitsOffTitle')}>
        {logging ? (
          <>
            <b class={hits ? undefined : 'is-zero'}>{formatNumber(hits?.count ?? 0)}</b>
            <small>{t('hitsWindow')}</small>
          </>
        ) : (
          <small aria-hidden="true">–</small>
        )}
      </div>
      <MenuButton
        label={`${t('moreActions')}: ${rule.name}`}
        icon="more"
        items={items}
        class="rule__menu"
        tabIndex={inner}
      />
    </li>
  );
}

/** Deletes rules; asks first when that cannot be taken back with one click. */
async function removeRules(rules: StoredRule[]): Promise<void> {
  const deletable = rules.filter((rule) => !isProtectionRule(rule));
  if (!deletable.length) {
    return;
  }
  const locked = deletable.filter((rule) => rule.lock);
  if (deletable.length >= 3 || locked.length) {
    const confirmed = await confirm({
      title: plural('confirmDeleteRulesTitle', deletable.length),
      body: (
        <>
          <p>{t('confirmDeleteRulesBody')}</p>
          {locked.length > 0 && <p>{plural('confirmDeleteLocked', locked.length)}</p>}
        </>
      ),
      confirmLabel: plural('confirmDeleteRulesButton', deletable.length),
      cancelLabel: t('dontDelete'),
      danger: true,
    });
    if (!confirmed) {
      return;
    }
  }
  const byAccount = new Map<string, StoredRule[]>();
  for (const rule of deletable) {
    byAccount.set(rule.accountId, [...(byAccount.get(rule.accountId) ?? []), rule]);
  }
  for (const [accountId, list] of byAccount) {
    await deleteRules(accountId, list).catch(reportError);
  }
}

export function RulesView(): JSX.Element {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Set<FilterId>>(new Set());
  const [project, setProject] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const sections = visibleAccounts.value.map((account: AccountInfo) => {
    const entry = rulesByAccount.value[account.id];
    return {
      account,
      error: entry?.error ?? null,
      rules: entry?.list?.rules ?? [],
      logging: entry?.list?.logging ?? false,
    };
  });
  const all = sections.flatMap((section) => section.rules);
  const needle = query.trim().toLowerCase();
  const filtering = needle !== '' || filters.size > 0 || project !== '';
  const allProjects = [
    ...new Set(
      visibleAccounts.value.flatMap((account) => projectNames(projects.value, account.id))
    ),
  ].sort((a, b) => a.localeCompare(b));

  const visible = useMemo(() => {
    const matches = (rule: StoredRule): boolean => {
      if (project && projectOf(rule.accountId, rule.name) !== project) {
        return false;
      }
      for (const filter of filters) {
        if (!matchesFilter(rule, filter)) {
          return false;
        }
      }
      if (!needle) {
        return true;
      }
      const haystack = `${rule.name} ${segmentsToText(describe(rule))}`.toLowerCase();
      return haystack.includes(needle);
    };
    return new Set(all.filter(matches).map(keyOf));
  }, [all, needle, filters, project, projects.value, hitStats.value]);

  const shown = all.filter((rule) => visible.has(keyOf(rule)));
  const byKey = new Map(all.map((rule) => [keyOf(rule), rule]));
  const selectedRules = shown.filter((rule) => selected.has(keyOf(rule)));
  const counts = Object.fromEntries(
    FILTERS.map((filter) => [
      filter.id,
      all.filter((rule) => matchesFilter(rule, filter.id)).length,
    ])
  ) as Record<FilterId, number>;
  const anyLogging = Object.keys(hitStats.value).length > 0;
  const showOrderHint =
    !settings.value.orderHintDismissed &&
    all.some((rule) => !isProtectionRule(rule) && rule.actions.some((a) => a.type === 'stop'));

  // Typing an address into the search answers "is this sender protected?".
  const lookup = /^[^\s@]*@[^\s@]+\.[a-z]{2,}$/i.test(query.trim()) ? query.trim() : '';
  const lookupProtected =
    !!lookup &&
    visibleAccounts.value.some((account) =>
      isProtectedAuthor(`<${lookup.toLowerCase()}>`, protectionEntriesOf(account.id))
    );

  /** Ending a project turns its rules off; nothing is deleted. */
  const endProject = async (disable: boolean): Promise<void> => {
    if (disable) {
      const confirmed = await confirm({
        title: t('confirmProjectEndTitle', { project }),
        body: <p>{plural('confirmProjectEndBody', shown.filter((rule) => rule.enabled).length)}</p>,
        confirmLabel: t('projectEnd'),
      });
      if (!confirmed) {
        return;
      }
    }
    for (const account of visibleAccounts.value) {
      await setProjectEnabled(account.id, project, !disable).catch(reportError);
    }
  };

  const toggleFilter = (id: FilterId): void => {
    const next = new Set(filters);
    if (!next.delete(id)) {
      next.add(id);
    }
    setFilters(next);
  };

  const select = (rule: StoredRule, range: boolean): void => {
    const key = keyOf(rule);
    const next = new Set(selected);
    if (range && anchorKey) {
      const keys = shown.map(keyOf);
      const from = keys.indexOf(anchorKey);
      const to = keys.indexOf(key);
      if (from >= 0 && to >= 0) {
        for (const k of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          next.add(k);
        }
      }
    } else if (!next.delete(key)) {
      next.add(key);
    }
    setSelected(next);
    setAnchorKey(key);
  };

  const finishDrop = (): void => {
    const source = dragKey ? byKey.get(dragKey) : undefined;
    const target = drop ? byKey.get(drop.key) : undefined;
    setDragKey(null);
    setDrop(null);
    if (!source || !target || source.accountId !== target.accountId || source === target) {
      return;
    }
    let to = target.index + (drop!.after ? 1 : 0);
    if (source.index < to) {
      to--;
    }
    void moveRule(source.accountId, source, to).catch(reportError);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('rule')) {
      return;
    }
    const keys = shown.map(keyOf);
    const at = focusKey ? keys.indexOf(focusKey) : -1;
    const rule = focusKey ? byKey.get(focusKey) : undefined;
    const focusAt = (index: number): void => {
      const key = keys[Math.max(0, Math.min(index, keys.length - 1))];
      if (key) {
        setFocusKey(key);
        document.querySelector<HTMLElement>(`.rule[data-key="${CSS.escape(key)}"]`)?.focus();
      }
    };
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      if (rule && !filtering && !isProtectionRule(rule)) {
        const step = (event.key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 10 : 1);
        void moveRule(rule.accountId, rule, rule.index + step).catch(reportError);
      } else if (filtering) {
        announce(t('reorderUnavailable'));
      }
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.key === 'a') {
        event.preventDefault();
        setSelected(new Set(keys));
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        event.preventDefault();
        focusAt(at + 1);
        break;
      case 'ArrowUp':
      case 'k':
        event.preventDefault();
        focusAt(at - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(keys.length - 1);
        break;
      case ' ':
        event.preventDefault();
        if (rule) {
          select(rule, event.shiftKey);
        }
        break;
      case 'Enter':
      case 'e':
        if (rule) {
          event.preventDefault();
          if (isProtectionRule(rule)) {
            void navigate('settings');
          } else {
            void openEditorForRule(rule.accountId, rule);
          }
        }
        break;
      case 't':
        // Like Delete, the row shortcuts act on the selection when there is one.
        if (rule && selectedRules.length) {
          void bulk(!rule.enabled);
        } else if (rule) {
          void setRulesEnabled(rule.accountId, [rule], !rule.enabled).catch(reportError);
        }
        break;
      case 'd':
        if (rule && !rule.lock && !isProtectionRule(rule)) {
          void duplicateRule(rule.accountId, rule).catch(reportError);
        }
        break;
      case 'x':
        if (selectedRules.length) {
          runSelected();
        } else if (rule && !isProtectionRule(rule)) {
          requestRun({
            accountId: rule.accountId,
            rules: [{ ...rule, originalName: rule.name }],
            once: false,
          });
        }
        break;
      case 'Delete':
        event.preventDefault();
        // Keep focus in the list: move to the neighbour, then to whatever holds the tab stop.
        focusAt(at + 1 < keys.length ? at + 1 : at - 1);
        void removeRules(selectedRules.length ? selectedRules : rule ? [rule] : []).then(() =>
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) {
              document.querySelector<HTMLElement>('.rule[tabindex="0"]')?.focus();
            }
          })
        );
        break;
      case 'Escape':
        setSelected(new Set());
        break;
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const element = event.target as HTMLElement;
      const free = element === document.body || !!element.closest('.rule');
      if (event.key === '/' && free && !['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const bulk = async (enabled: boolean): Promise<void> => {
    const byAccount = new Map<string, StoredRule[]>();
    for (const rule of selectedRules) {
      byAccount.set(rule.accountId, [...(byAccount.get(rule.accountId) ?? []), rule]);
    }
    for (const [accountId, list] of byAccount) {
      await setRulesEnabled(accountId, list, enabled).catch(reportError);
    }
  };

  const runSelected = (): void => {
    const first = selectedRules[0];
    if (!first) {
      return;
    }
    requestRun({
      accountId: first.accountId,
      rules: selectedRules
        .filter((rule) => rule.accountId === first.accountId && !isProtectionRule(rule))
        .map((rule) => ({ ...rule, originalName: rule.name })),
      once: false,
    });
  };

  // Starter rules open as drafts in the editor; nothing is saved until the user says so.
  const templateAccount = primaryAccount.value;
  const me = templateAccount?.addresses[0] ?? '';
  const templateItems: MenuItem[] = TEMPLATE_IDS.filter((id) => templateAvailable(id, { me })).map(
    (id) => ({
      label: t(`tpl_${id}`),
      disabled: !templateAccount,
      run: () => {
        if (templateAccount) {
          const names = Object.fromEntries(
            TEMPLATE_IDS.map((other) => [other, t(`tpl_${other}`)])
          ) as Record<TemplateId, string>;
          void openEditorForDraft(templateAccount.id, buildTemplate(id, { me, names }));
        }
      },
    })
  );

  const firstKey = shown[0] ? keyOf(shown[0]) : null;
  const tabKey = focusKey && visible.has(focusKey) ? focusKey : firstKey;

  return (
    <div class="page rules">
      <header class="page__head">
        <div>
          <h1>{t('navRules')}</h1>
          <p class="page__sub">{t('rulesSubtitle')}</p>
        </div>
        <div class="page__actions">
          <MenuButton
            label={t('templatesLabel')}
            text={t('templatesButton')}
            items={templateItems}
          />
          <button type="button" class="btn btn--primary" onClick={newRule}>
            <Icon name="plus" />
            {t('newRule')}
          </button>
        </div>
      </header>

      {selectedRules.length > 0 ? (
        <div class="toolbar toolbar--bulk" role="toolbar" aria-label={t('bulkActions')}>
          <strong>{plural('selectedCount', selectedRules.length)}</strong>
          <button type="button" class="btn btn--small" onClick={() => void bulk(true)}>
            {t('enable')}
          </button>
          <button type="button" class="btn btn--small" onClick={() => void bulk(false)}>
            {t('disable')}
          </button>
          <button type="button" class="btn btn--small" onClick={runSelected}>
            <Icon name="play" />
            {t('runNow')}
          </button>
          <button type="button" class="btn btn--small" onClick={() => setSelected(new Set())}>
            {t('clearSelection')}
          </button>
          <span class="toolbar__spacer" />
          <button
            type="button"
            class="btn btn--small btn--danger-outline"
            onClick={() => void removeRules(selectedRules).then(() => setSelected(new Set()))}
          >
            <Icon name="trash" />
            {t('delete')}
          </button>
        </div>
      ) : (
        <div class="toolbar" role="toolbar" aria-label={t('filterRules')}>
          <label class="search">
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              value={query}
              placeholder={t('searchRules')}
              aria-label={t('searchRules')}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setQuery('');
                } else if (event.key === 'ArrowDown') {
                  // From the search straight into the results.
                  event.preventDefault();
                  document.querySelector<HTMLElement>('.rule[tabindex="0"]')?.focus();
                }
              }}
            />
          </label>
          {allProjects.length > 0 && (
            <select
              class="field"
              aria-label={t('projectFilter')}
              value={project}
              onChange={(event) => setProject(event.currentTarget.value)}
            >
              <option value="">{t('projectAll')}</option>
              {allProjects.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {project && (
            <button
              type="button"
              class="btn"
              onClick={() => void endProject(shown.some((rule) => rule.enabled))}
            >
              {shown.some((rule) => rule.enabled) ? t('projectEnd') : t('projectResume')}
            </button>
          )}
          {FILTERS.filter((filter) => filter.id !== 'neverHit' || anyLogging).map((filter) => (
            <button
              key={filter.id}
              type="button"
              class={`chip${filter.id === 'broken' && counts.broken > 0 ? ' chip--danger' : ''}`}
              aria-pressed={filters.has(filter.id)}
              onClick={() => toggleFilter(filter.id)}
            >
              {t(filter.label)}
              <span class="chip__count">{formatNumber(counts[filter.id])}</span>
            </button>
          ))}
          <span class="toolbar__spacer" />
          <span class="muted">
            {filtering
              ? t('countOf', { shown: shown.length, total: all.length })
              : plural('ruleCount', all.length)}
          </span>
        </div>
      )}

      {lookup && (
        <Notice tone={lookupProtected ? 'ok' : 'info'} icon="shield">
          {t(lookupProtected ? 'protectedYes' : 'protectedNo', { address: lookup })}
        </Notice>
      )}

      {showOrderHint && (
        <Notice
          tone="info"
          actions={
            <button
              type="button"
              class="btn btn--small"
              onClick={() => void updateSettings({ orderHintDismissed: true })}
            >
              {t('understood')}
            </button>
          }
        >
          {t('orderHint')}
        </Notice>
      )}

      {!visibleAccounts.value.length && (
        <Notice tone="warn">
          {currentAccountId.value === ALL_ACCOUNTS
            ? t('noAccountWithRules')
            : t('accountHasNoRules')}
        </Notice>
      )}

      {/* The keyboard handler lives on the list so every row shares it. */}
      <div class="rules__lists" onKeyDown={onKeyDown}>
        {sections.map((section) => {
          const rows = section.rules.filter((rule) => visible.has(keyOf(rule)));
          return (
            <section key={section.account.id} class="rules__section">
              {sections.length > 1 && (
                <h2 class="rules__account">
                  {section.account.name}
                  <span class="muted">{plural('ruleCount', section.rules.length)}</span>
                </h2>
              )}
              {section.error && <Notice tone="danger">{section.error}</Notice>}
              {section.rules.length > 0 && !section.logging && (
                <p class="rules__logging muted">
                  {t('rulesLoggingOff')}{' '}
                  <button
                    type="button"
                    class="btn btn--small"
                    onClick={() => void setLogging(section.account.id, true).catch(reportError)}
                  >
                    {t('rulesLoggingOn')}
                  </button>
                </p>
              )}
              {!section.rules.length && !section.error && sections.length > 1 && (
                <p class="muted">{t('emptyRulesShort')}</p>
              )}
              {!section.rules.length && !section.error && sections.length === 1 && (
                <EmptyState
                  title={t('emptyRulesTitle')}
                  actions={
                    <>
                      <button
                        type="button"
                        class="btn btn--primary"
                        onClick={() => void navigate('cleanup')}
                      >
                        {t('emptyRulesCleanup')}
                      </button>
                      <button type="button" class="btn" onClick={newRule}>
                        {t('emptyRulesManual')}
                      </button>
                    </>
                  }
                >
                  {t('emptyRulesBody')}
                </EmptyState>
              )}
              {section.rules.length > 0 && !rows.length && (
                <EmptyState
                  title={t('emptySearchTitle')}
                  actions={
                    <button
                      type="button"
                      class="btn"
                      onClick={() => {
                        setQuery('');
                        setFilters(new Set());
                      }}
                    >
                      {t('resetFilters')}
                    </button>
                  }
                />
              )}
              {rows.length > 0 && (
                <ul class="rule-list" aria-label={t('rulesListLabel')}>
                  {rows.map((rule) => {
                    const key = keyOf(rule);
                    const dropping = drop?.key === key && dragKey !== key;
                    return (
                      <RuleRow
                        key={key}
                        rule={rule}
                        total={section.rules.length}
                        selected={selected.has(key)}
                        focused={tabKey === key}
                        sortable={!filtering}
                        dropBefore={dropping && !drop!.after}
                        dropAfter={dropping && drop!.after}
                        onFocus={() => setFocusKey(key)}
                        onSelect={(range) => select(rule, range)}
                        onDragStart={() => setDragKey(key)}
                        onDragOver={(after) => {
                          const source = dragKey ? byKey.get(dragKey) : undefined;
                          // Rules stay in their account and below the protection list.
                          if (
                            source?.accountId === rule.accountId &&
                            !(isProtectionRule(rule) && !after)
                          ) {
                            setDrop({ key, after });
                          }
                        }}
                        onDrop={finishDrop}
                        onDragEnd={() => {
                          setDragKey(null);
                          setDrop(null);
                        }}
                      />
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {all.length > 0 && <p class="hint rules__keys">{t('rulesShortcuts')}</p>}
    </div>
  );
}
