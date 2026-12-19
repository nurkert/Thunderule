/**
 * The rule editor: conditions, actions, triggers and lifetime on the left,
 * the live preview on the right, and the rule as one plain sentence on top.
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isIsoDate, toIsoDate } from '../../shared/expiry';
import type { Expiry } from '../../shared/expiry';
import {
  ACTION_GROUPS,
  ACTION_META,
  FIELD_GROUPS,
  FIELD_META,
  defaultAction,
  defaultValue,
  isDangerous,
  isTermComplete,
  operatorsFor,
  retargetTerm,
  valueKind,
} from '../../shared/fields';
import { templateSubject } from '../../shared/describe';
import { ACTION_TYPES, FIELDS, PRIORITIES, STATUSES, targetOf, toRule } from '../../shared/model';
import type {
  Action,
  ActionType,
  FieldId,
  MatchMode,
  OperatorId,
  Rule,
  Term,
  Triggers,
} from '../../shared/model';
import { projectNames } from '../../shared/labels';
import { hasErrors, suggestName, uniqueName, validateRule } from '../../shared/validate';
import type { Issue } from '../../shared/validate';
import { Icon } from '../components/Icon';
import { PreviewPanel } from '../components/Preview';
import { requestRun } from '../components/RunDialog';
import { IconButton, Notice, RuleSentence, Switch, confirm } from '../components/basics';
import { FolderSelect } from '../components/lists';
import { phrases, plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import { deleteRules, reportError, saveRule, toast } from '../state/actions';
import { navigate, navigationGuard } from '../state/navigation';
import type { View } from '../state/navigation';
import {
  accountById,
  capabilitiesOf,
  draft,
  effectiveSettings,
  projectOf,
  projects,
  rulesOf,
  tagName,
  tags,
} from '../state/store';
import type { Draft } from '../state/store';

const COMMON_HEADERS = ['List-Id', 'Reply-To', 'X-Mailer', 'Precedence', 'X-Spam-Status'];

type Lifetime = 'permanent' | 'until' | 'once';

function update(patch: Partial<Draft>): void {
  if (draft.value) {
    draft.value = { ...draft.value, ...patch };
  }
}

function updateRule(patch: Partial<Rule>): void {
  if (draft.value) {
    update({ rule: { ...draft.value.rule, ...patch } });
  }
}

function issueText(issue: Issue): string {
  return t(`issue_${issue.code}` as MessageKey);
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

function TermValue(props: {
  term: Term;
  accountId: string;
  onChange: (value: Term['value']) => void;
  onEnter: () => void;
}): JSX.Element | null {
  const { term } = props;
  const label = t('conditionValue');
  switch (valueKind(term)) {
    case 'none':
      return <span class="row__filler" />;
    case 'date':
      return (
        <input
          class="field"
          type="date"
          aria-label={label}
          value={typeof term.value === 'string' ? term.value : ''}
          onInput={(event) => props.onChange(event.currentTarget.value)}
        />
      );
    case 'number':
      return (
        <span class="field field--unit">
          <input
            type="number"
            min="0"
            aria-label={label}
            value={typeof term.value === 'number' ? term.value : ''}
            onInput={(event) => {
              const number = event.currentTarget.valueAsNumber;
              props.onChange(Number.isFinite(number) ? number : '');
            }}
          />
          <span class="field__unit">
            {t(
              term.field === 'size'
                ? 'unitKb'
                : term.field === 'ageInDays'
                  ? 'unitDays'
                  : 'unitPercent'
            )}
          </span>
        </span>
      );
    case 'priority':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(term.value)}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {phrases.priority[priority]}
            </option>
          ))}
        </select>
      );
    case 'status':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(term.value)}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {phrases.status[status]}
            </option>
          ))}
        </select>
      );
    case 'junk':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(term.value)}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          <option value="junk">{phrases.junkStatus.junk}</option>
          <option value="notJunk">{phrases.junkStatus.notJunk}</option>
        </select>
      );
    case 'tag':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(term.value ?? '')}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          <option value="">{t('chooseTag')}</option>
          {tags.value.map((tag) => (
            <option key={tag.key} value={tag.key}>
              {tag.tag}
            </option>
          ))}
        </select>
      );
    case 'addressBook': {
      const books = capabilitiesOf(props.accountId)?.addressBooks ?? [];
      return (
        <select
          class="field"
          aria-label={label}
          value={String(term.value ?? '')}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          <option value="">{t('chooseAddressBook')}</option>
          {books.map((book) => (
            <option key={book.uri} value={book.uri}>
              {book.name}
            </option>
          ))}
        </select>
      );
    }
    default:
      return (
        <input
          class="field field--mono"
          type="text"
          aria-label={label}
          placeholder={t(`placeholder_${FIELD_META[term.field].group}` as MessageKey)}
          value={term.value == null ? '' : String(term.value)}
          onInput={(event) => props.onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
              props.onEnter();
            }
          }}
        />
      );
  }
}

function TermRow(props: {
  term: Term;
  index: number;
  accountId: string;
  operators: Partial<Record<FieldId, OperatorId[]>>;
  issue: Issue | undefined;
  autoFocus: boolean;
  onChange: (term: Term) => void;
  onRemove: () => void;
  onEnter: () => void;
}): JSX.Element {
  const { term, operators } = props;
  const select = useRef<HTMLSelectElement>(null);
  const fields = FIELDS.filter((field) => operators[field] && field !== 'custom');
  const ops = operators[term.field] ?? [];
  // A stored rule may use something this account's current triggers do not offer; keep it visible.
  const shownOps = ops.includes(term.op) || term.op === 'unknown' ? ops : [term.op, ...ops];

  useEffect(() => {
    if (props.autoFocus) {
      select.current?.focus();
    }
  }, [props.autoFocus]);

  return (
    <div class={`row row--term${props.issue ? ' is-invalid' : ''}`}>
      <select
        ref={select}
        class="field"
        aria-label={`${t('conditionField')} ${props.index + 1}`}
        aria-invalid={props.issue ? 'true' : undefined}
        aria-describedby={props.issue ? `term-error-${props.index}` : undefined}
        value={term.field}
        onChange={(event) =>
          props.onChange(retargetTerm(term, event.currentTarget.value as FieldId, operators))
        }
      >
        {FIELD_GROUPS.map((group) => {
          const members = fields.filter((field) => FIELD_META[field].group === group);
          if (!members.length) {
            return null;
          }
          return (
            <optgroup key={group} label={t(`fieldGroup_${group}` as MessageKey)}>
              {members.map((field) => (
                <option key={field} value={field}>
                  {t(`field_${field}` as MessageKey)}
                </option>
              ))}
            </optgroup>
          );
        })}
        {!fields.includes(term.field as (typeof fields)[number]) && (
          <option value={term.field}>{t(`field_${term.field}` as MessageKey)}</option>
        )}
      </select>
      {term.field === 'header' && (
        <>
          <input
            class="field field--mono row__header"
            type="text"
            list="header-names"
            aria-label={t('headerName')}
            placeholder="List-Id"
            value={term.header ?? ''}
            onInput={(event) => props.onChange({ ...term, header: event.currentTarget.value })}
          />
        </>
      )}
      <select
        class="field"
        aria-label={`${t('conditionOperator')} ${props.index + 1}`}
        value={term.op}
        onChange={(event) => {
          const op = event.currentTarget.value as OperatorId;
          const next: Term = { ...term, op };
          if (valueKind(next) !== valueKind(term)) {
            next.value = defaultValue(valueKind(next));
          }
          props.onChange(next);
        }}
      >
        {shownOps.map((op) => (
          <option key={op} value={op}>
            {t(`op_${op}` as MessageKey)}
          </option>
        ))}
      </select>
      <TermValue
        term={term}
        accountId={props.accountId}
        onChange={(value) => props.onChange({ ...term, value })}
        onEnter={props.onEnter}
      />
      <IconButton
        icon="close"
        label={`${t('removeCondition')} ${props.index + 1}`}
        onClick={props.onRemove}
      />
      {props.issue && (
        <p id={`term-error-${props.index}`} class="row__error">
          {issueText(props.issue)}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function ActionValue(props: {
  action: Action;
  accountId: string;
  onChange: (action: Action) => void;
}): JSX.Element {
  const { action } = props;
  const label = t('actionValue');
  switch (ACTION_META[action.type].param) {
    case 'folder':
      return (
        <FolderSelect
          label={t('targetFolder')}
          accountId={props.accountId}
          allowCreate
          value={action.folder ?? null}
          onChange={(folder) => props.onChange({ ...action, folder })}
        />
      );
    case 'tag':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(action.value ?? '')}
          onChange={(event) => props.onChange({ ...action, value: event.currentTarget.value })}
        >
          <option value="">{t('chooseTag')}</option>
          {tags.value.map((tag) => (
            <option key={tag.key} value={tag.key}>
              {tag.tag}
            </option>
          ))}
        </select>
      );
    case 'priority':
      return (
        <select
          class="field"
          aria-label={label}
          value={String(action.value)}
          onChange={(event) => props.onChange({ ...action, value: event.currentTarget.value })}
        >
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {phrases.priority[priority]}
            </option>
          ))}
        </select>
      );
    case 'junk':
      return (
        <select
          class="field"
          aria-label={label}
          value={Number(action.value) >= 50 ? '100' : '0'}
          onChange={(event) =>
            props.onChange({ ...action, value: Number(event.currentTarget.value) })
          }
        >
          <option value="100">{phrases.junkStatus.junk}</option>
          <option value="0">{phrases.junkStatus.notJunk}</option>
        </select>
      );
    case 'address':
      return (
        <input
          class="field field--mono"
          type="email"
          aria-label={t('forwardAddress')}
          placeholder="name@example.org"
          value={String(action.value ?? '')}
          onInput={(event) => props.onChange({ ...action, value: event.currentTarget.value })}
        />
      );
    case 'template': {
      const templates = capabilitiesOf(props.accountId)?.templates ?? [];
      const current = String(action.value ?? '');
      return (
        <select
          class="field"
          aria-label={t('chooseTemplate')}
          value={current}
          onChange={(event) => props.onChange({ ...action, value: event.currentTarget.value })}
        >
          <option value="">{t('chooseTemplate')}</option>
          {templates.map((template) => (
            <option key={template.uri} value={template.uri}>
              {template.subject}
            </option>
          ))}
          {current && !templates.some((template) => template.uri === current) && (
            <option value={current}>{templateSubject(current) || current}</option>
          )}
        </select>
      );
    }
    case 'text':
      return (
        <input
          class="field field--mono"
          type="text"
          aria-label={label}
          value={String(action.value ?? '')}
          readOnly={action.type === 'reply' || action.type === 'custom'}
        />
      );
    default:
      return <span class="row__filler" />;
  }
}

function ActionRow(props: {
  action: Action;
  index: number;
  count: number;
  accountId: string;
  available: ActionType[];
  issue: Issue | undefined;
  autoFocus: boolean;
  onChange: (action: Action) => void;
  onRemove: () => void;
  onMove: (step: number) => void;
}): JSX.Element {
  const { action } = props;
  const dangerous = isDangerous(action);
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (props.autoFocus) {
      select.current?.focus();
    }
  }, [props.autoFocus]);

  const changeType = async (type: ActionType): Promise<void> => {
    if (isDangerous({ type }) && !isDangerous(action)) {
      // Each risky action names its own consequence.
      const kind = type === 'forward' ? 'Forward' : type === 'reply' ? 'Reply' : 'DeleteAction';
      const confirmed = await confirm({
        title: t(`confirm${kind}Title`),
        body: <p>{t(`confirm${kind}Body`)}</p>,
        confirmLabel: t(`confirm${kind}Button`),
        danger: true,
      });
      if (!confirmed) {
        // Nothing changed in state, so the select has to be put back by hand.
        if (select.current) {
          select.current.value = action.type;
        }
        return;
      }
    }
    props.onChange(defaultAction(type));
  };

  return (
    <div
      class={`row row--action${dangerous ? ' row--danger' : ''}${props.issue ? ' is-invalid' : ''}`}
      onKeyDown={(event) => {
        if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          props.onMove(event.key === 'ArrowUp' ? -1 : 1);
        }
      }}
    >
      <select
        ref={select}
        class="field"
        aria-label={`${t('actionType')} ${props.index + 1}`}
        aria-invalid={props.issue ? 'true' : undefined}
        aria-describedby={props.issue ? `action-error-${props.index}` : undefined}
        value={action.type}
        onChange={(event) => void changeType(event.currentTarget.value as ActionType)}
      >
        {ACTION_GROUPS.map((group) => {
          const members = props.available.filter((type) => ACTION_META[type].group === group);
          if (!members.length) {
            return null;
          }
          return (
            <optgroup key={group} label={t(`actionGroup_${group}` as MessageKey)}>
              {members.map((type) => (
                <option key={type} value={type}>
                  {t(`action_${type}` as MessageKey)}
                </option>
              ))}
            </optgroup>
          );
        })}
        {!props.available.includes(action.type) && (
          <option value={action.type}>{t(`action_${action.type}` as MessageKey)}</option>
        )}
      </select>
      <ActionValue action={action} accountId={props.accountId} onChange={props.onChange} />
      <span class="row__tools">
        <IconButton
          icon="chevronDown"
          class="flip"
          label={t('moveActionUp')}
          disabled={props.index === 0}
          onClick={() => props.onMove(-1)}
        />
        <IconButton
          icon="chevronDown"
          label={t('moveActionDown')}
          disabled={props.index === props.count - 1}
          onClick={() => props.onMove(1)}
        />
        <IconButton icon="close" label={t('removeAction')} onClick={props.onRemove} />
      </span>
      {dangerous && (
        <p class="row__note">
          <Icon name="warning" size={14} />
          {t(
            action.type === 'forward'
              ? 'forwardNote'
              : action.type === 'reply'
                ? 'replyNote'
                : 'deleteNote'
          )}
        </p>
      )}
      {props.issue && (
        <p id={`action-error-${props.index}`} class="row__error">
          {issueText(props.issue)}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

function triggerSummary(triggers: Triggers): string {
  const parts: string[] = [];
  if (triggers.incoming !== 'off') {
    parts.push(t('triggerIncomingShort'));
  }
  if (triggers.manual) {
    parts.push(t('triggerManualShort'));
  }
  if (triggers.archive) {
    parts.push(t('triggerArchiveShort'));
  }
  if (triggers.afterSend) {
    parts.push(t('triggerAfterSendShort'));
  }
  if (triggers.periodic) {
    parts.push(t('triggerPeriodicShort'));
  }
  return parts.join(', ');
}

export function EditorView(): JSX.Element | null {
  const current = draft.value;
  const [showIssues, setShowIssues] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lifetime, setLifetime] = useState<Lifetime>(current?.expiry ? 'until' : 'permanent');
  // A new rule starts in its first condition, an existing one in its name.
  const [focusTerm, setFocusTerm] = useState(current && !current.target ? 0 : -1);
  // What a new draft looked like when it was opened, to tell whether it was touched.
  const pristine = useRef(current ? JSON.stringify(toRule(current.rule)) : null);
  const [focusAction, setFocusAction] = useState(-1);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!current) {
      void navigate('rules');
    }
  }, [current]);

  useEffect(() => {
    if (current?.target) {
      nameInput.current?.focus();
    }
    // Only when the editor opens.
  }, []);

  const accountId = current?.accountId ?? '';
  const rule = current?.rule;
  const capabilities = capabilitiesOf(accountId);
  const operators = useMemo(
    () => (capabilities && rule ? operatorsFor(capabilities, rule.triggers) : {}),
    [capabilities, rule?.triggers.incoming]
  );
  const otherNames = useMemo(
    () =>
      rulesOf(accountId)
        .filter((other) => other.name !== current?.originalName)
        .map((other) => other.name),
    [accountId, current?.originalName]
  );

  const dirty =
    !!current &&
    (current.project.trim() !==
      (current.originalName ? projectOf(accountId, current.originalName) : '') ||
      JSON.stringify(toRule(current.rule)) !==
        (current.original ? JSON.stringify(current.original) : pristine.current) ||
      (current.target !== null && lifetime === 'permanent' && current.expiry !== null));

  // The guard reads the current state when it is asked, not when an effect
  // last ran: right after a save there must be no "discard changes?" prompt.
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  useEffect(() => {
    navigationGuard.value = () =>
      dirtyNow.current
        ? confirm({
            title: t('confirmDiscardTitle'),
            body: <p>{t('confirmDiscardBody')}</p>,
            confirmLabel: t('discardChanges'),
            cancelLabel: t('keepEditing'),
            danger: true,
          })
        : Promise.resolve(true);
    return () => {
      navigationGuard.value = null;
    };
  }, []);

  if (!current || !rule) {
    return null;
  }

  const account = accountById(accountId);
  const locked =
    rule.lock === 'unparseable' ||
    rule.lock === 'grouping' ||
    rule.lock === 'mixedBoolean' ||
    rule.lock === 'unknownTerm';
  const actionsLocked = rule.lock === 'unparseable' || rule.lock === 'unknownAction';
  const issues = validateRule(rule, { operators, otherNames });
  const visibleIssues = showIssues ? issues : [];
  const issueFor = (kind: 'term' | 'action', index: number): Issue | undefined =>
    visibleIssues.find((issue) => issue.part?.kind === kind && issue.part.index === index);
  // Rows that are still being filled in must not blank the preview.
  const completeTerms = rule.terms.filter(isTermComplete);
  const ignoredTerms = locked ? 0 : rule.terms.length - completeTerms.length;
  const previewable = locked || rule.match === 'everything' || completeTerms.length > 0;
  const previewRule = previewable
    ? {
        ...rule,
        terms: locked ? rule.terms : completeTerms,
        index: current.target?.index,
        originalName: current.target?.name,
      }
    : null;
  const placeholderName = suggestName(rule, phrases, { tagName });

  const lockedTypes: ActionType[] = [
    ...(effectiveSettings.value.lockDelete ? (['delete', 'deleteFromPop'] as const) : []),
    ...(effectiveSettings.value.lockForward ? (['forward'] as const) : []),
  ];
  const isPop = capabilities?.serverType === 'pop3';
  const availableActions = ACTION_TYPES.filter(
    (type) =>
      !lockedTypes.includes(type) &&
      type !== 'custom' &&
      // Replying needs a template to reply with.
      (type !== 'reply' || (capabilities?.templates.length ?? 0) > 0) &&
      (isPop || ACTION_META[type].group !== 'pop')
  );

  const setTerms = (terms: Term[]): void => updateRule({ terms });
  const setActions = (actions: Action[]): void => updateRule({ actions });

  const blocksMode = rule.match === 'blocks';
  /** Adds a condition at `position` (default: the end); `startsBlock` opens a new alternative. */
  const addTerm = (term?: Term, position = rule.terms.length, startsBlock = false): void => {
    const field: FieldId = operators.from
      ? 'from'
      : ((Object.keys(operators)[0] as FieldId) ?? 'subject');
    const added = term ?? retargetTerm({ field, op: 'contains', value: '' }, field, operators);
    const next = [...rule.terms];
    next.splice(position, 0, startsBlock ? { ...added, startsBlock: true } : added);
    setTerms(next);
    setFocusTerm(position);
  };

  const addAction = (): void => {
    const used = new Set(rule.actions.map((action) => action.type));
    const type =
      (['move', 'tag', 'markRead', 'star'] as const).find((candidate) => !used.has(candidate)) ??
      'markRead';
    setActions([...rule.actions, defaultAction(type)]);
    setFocusAction(rule.actions.length);
  };

  const me = account?.addresses[0] ?? '';
  const quick: { key: MessageKey; terms: Term[] }[] = [];
  if (me && operators.to && operators.cc) {
    quick.push(
      { key: 'quickDirect', terms: [{ field: 'to', op: 'contains', value: me }] },
      {
        key: 'quickOnlyCc',
        terms: [
          { field: 'cc', op: 'contains', value: me },
          { field: 'to', op: 'notContains', value: me },
        ],
      }
    );
  }
  if (operators.status) {
    quick.push({ key: 'quickUnread', terms: [{ field: 'status', op: 'isNot', value: 'read' }] });
  }
  if (operators.ageInDays) {
    quick.push({ key: 'quickOld', terms: [{ field: 'ageInDays', op: 'greaterThan', value: 30 }] });
  }
  if (operators.hasAttachment) {
    quick.push({
      key: 'quickAttachment',
      terms: [{ field: 'hasAttachment', op: 'is', value: null }],
    });
  }

  const leave = (): void => {
    void navigate((current.origin as View) || 'rules').then((left) => {
      if (left) {
        draft.value = null;
      }
    });
  };

  const expiryValue: Expiry | null =
    lifetime === 'until' && current.expiry && isIsoDate(current.expiry.until)
      ? current.expiry
      : null;

  const save = async (): Promise<void> => {
    setShowIssues(true);
    if (hasErrors(issues)) {
      toast(plural('toastFixIssues', issues.filter((issue) => issue.severity === 'error').length), {
        tone: 'warn',
      });
      // Take the user to the first thing that needs fixing.
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>('.editor .is-invalid select, .editor .is-invalid input')
          ?.focus()
      );
      return;
    }
    if (lifetime === 'until' && !expiryValue) {
      toast(t('toastExpiryDateMissing'), { tone: 'warn' });
      return;
    }
    setSaving(true);
    try {
      const name = rule.name.trim() || uniqueName(placeholderName, otherNames);
      const saved = await saveRule({
        accountId,
        target: current.target,
        rule: { ...rule, name },
        expiry: lifetime === 'until' ? expiryValue : null,
        project: current.project.trim(),
      });
      const before = current.original;
      update({
        rule: toRule(saved),
        original: toRule(saved),
        target: targetOf(saved),
        originalName: saved.name,
      });
      dirtyNow.current = false;
      setShowIssues(false);
      const folders = current.previewFolders.slice(0, 1);
      let message = t(current.target ? 'toastRuleUpdated' : 'toastRuleSaved', { name: saved.name });
      const conditionsChanged =
        !!before &&
        !saved.lock &&
        JSON.stringify([before.match, before.terms]) !== JSON.stringify([saved.match, saved.terms]);
      if (conditionsChanged && before && folders[0]) {
        // A changed condition can widen a rule a lot; say so with numbers.
        const count = async (candidate: Rule): Promise<number | null> => {
          try {
            const result = await messenger.thunderule.preview({
              channel: `saved-${candidate === before ? 'before' : 'after'}`,
              accountId,
              rule: { ...candidate, name: candidate.name || 'rule' },
              folders: [{ accountId: folders[0]!.accountId, path: folders[0]!.path }],
              limit: 0,
            });
            return result.cancelled || result.warnings.length ? null : result.matched;
          } catch {
            return null;
          }
        };
        const [was, now] = [await count(before), await count(toRule(saved))];
        if (was !== null && now !== null && was !== now) {
          message += ` ${t('toastMatchesChanged', { folder: folders[0].name ?? '', before: was, after: now })}`;
        }
      }
      toast(message, {
        tone: 'ok',
        timeout: 15_000,
        actions: [
          {
            label: t('applyToExisting'),
            run: () =>
              requestRun({
                accountId,
                rules: [{ ...saved, originalName: saved.name }],
                folders,
                once: false,
                newRuleName: current.target ? undefined : saved.name,
              }),
          },
        ],
      });
    } catch (error) {
      reportError(error);
    } finally {
      setSaving(false);
    }
  };

  const run = (once: boolean): void => {
    setShowIssues(true);
    if (hasErrors(issues.filter((issue) => issue.code !== 'duplicateName'))) {
      toast(t('toastFixBeforeRun'), { tone: 'warn' });
      return;
    }
    requestRun({
      accountId,
      rules: [
        {
          ...rule,
          name: rule.name.trim() || placeholderName,
          index: current.target?.index,
          originalName: current.target?.name,
        },
      ],
      folders: current.previewFolders.slice(0, 1),
      once,
    });
  };

  const remove = async (): Promise<void> => {
    const stored = rulesOf(accountId).find((candidate) => candidate.name === current.originalName);
    if (!stored) {
      return;
    }
    await deleteRules(accountId, [stored]).catch(reportError);
    navigationGuard.value = null;
    draft.value = null;
    void navigate('rules');
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey || lifetime === 'once') {
        run(lifetime === 'once');
      } else {
        void save();
      }
    } else if (mod && event.key === 's') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape' && !event.defaultPrevented) {
      const element = event.target as HTMLElement;
      if (!element.closest('.popover') && !element.closest('dialog')) {
        leave();
      }
    }
  };

  const triggers = rule.triggers;
  const setTriggers = (patch: Partial<Triggers>): void =>
    updateRule({ triggers: { ...triggers, ...patch } });
  const errorCount = visibleIssues.filter((issue) => issue.severity === 'error').length;
  const general = visibleIssues.filter((issue) => !issue.part);

  return (
    // The whole editor listens for its shortcuts.
    <div class="page editor" onKeyDown={onKeyDown}>
      <header class="editor__head">
        <button type="button" class="btn btn--ghost" onClick={leave}>
          <Icon name="back" />
          {t('back')}
        </button>
        <input
          ref={nameInput}
          class="editor__name"
          type="text"
          value={rule.name}
          placeholder={placeholderName}
          aria-label={t('ruleName')}
          maxLength={120}
          onInput={(event) => updateRule({ name: event.currentTarget.value })}
        />
        <Switch
          checked={rule.enabled}
          label={rule.enabled ? t('ruleIsOn') : t('ruleIsOff')}
          onChange={(enabled) => updateRule({ enabled })}
        />
        {current.target && (
          <IconButton icon="trash" label={t('deleteRule')} onClick={() => void remove()} />
        )}
        {lifetime === 'once' ? (
          <button type="button" class="btn btn--primary" onClick={() => run(true)}>
            <Icon name="play" />
            {t('runOnce')}
          </button>
        ) : (
          <button
            type="button"
            class="btn btn--primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {t('saveRule')}
          </button>
        )}
      </header>

      <div class="editor__sentence">
        <RuleSentence rule={rule} />
        <p class="editor__meta">
          {account?.name}
          {' · '}
          {lifetime === 'once'
            ? t('sentenceOnce')
            : `${triggerSummary(triggers)}${
                expiryValue
                  ? ` · ${t(
                      expiryValue.then === 'delete'
                        ? 'sentenceUntilDelete'
                        : 'sentenceUntilDisable',
                      {
                        date: phrases.formatDate(expiryValue.until),
                      }
                    )}`
                  : ''
              }`}
          {dirty && lifetime !== 'once' && <span class="editor__dirty">{t('unsaved')}</span>}
        </p>
      </div>

      <div class="editor__body">
        <form class="editor__form" onSubmit={(event) => event.preventDefault()}>
          {errorCount > 0 && (
            <Notice tone="danger">
              <p>{plural('issuesSummary', errorCount)}</p>
              {general.length > 0 && (
                <ul>
                  {general.map((issue) => (
                    <li key={issue.code}>{issueText(issue)}</li>
                  ))}
                </ul>
              )}
            </Notice>
          )}
          {visibleIssues
            .filter((issue) => issue.severity === 'warning')
            .map((issue) => (
              <Notice key={issue.code} tone="warn">
                {issueText(issue)}
              </Notice>
            ))}

          <section class="group" aria-labelledby="group-if">
            <div class="group__head">
              <h2 id="group-if">{t('groupIf')}</h2>
              {!locked && (
                <select
                  class="field field--inline"
                  aria-label={t('matchMode')}
                  value={rule.match}
                  onChange={(event) => {
                    const match = event.currentTarget.value as MatchMode;
                    // Block markers only mean something for alternatives.
                    updateRule({
                      match,
                      terms:
                        match === 'blocks'
                          ? rule.terms
                          : rule.terms.map(({ startsBlock: _startsBlock, ...term }) => term),
                    });
                  }}
                >
                  <option value="all">{t('matchAll')}</option>
                  <option value="any">{t('matchAny')}</option>
                  <option value="blocks">{t('matchBlocks')}</option>
                  <option value="everything">{t('matchEverything')}</option>
                </select>
              )}
            </div>
            {locked ? (
              <Notice tone="info">{t(`lock_${rule.lock!}` as MessageKey)}</Notice>
            ) : rule.match === 'everything' ? (
              <Notice tone="warn">{t('matchEverythingNote')}</Notice>
            ) : (
              <>
                {rule.terms.map((term, index) => {
                  const opensBlock = blocksMode && (index === 0 || !!term.startsBlock);
                  const blockNumber = rule.terms
                    .slice(0, index + 1)
                    .filter((other, i) => i === 0 || other.startsBlock).length;
                  return (
                    <div key={index} class={blocksMode ? 'alt-term' : undefined}>
                      {opensBlock && (
                        <p class={`alt-head${index > 0 ? ' alt-head--or' : ''}`}>
                          {index > 0 && <span class="alt-or">{t('altOr')}</span>}
                          <span>{t('altTitle', { number: blockNumber })}</span>
                          <span class="muted">{t('altAllOf')}</span>
                        </p>
                      )}
                      <TermRow
                        term={term}
                        index={index}
                        accountId={accountId}
                        operators={operators}
                        issue={issueFor('term', index)}
                        autoFocus={focusTerm === index}
                        onChange={(next) =>
                          setTerms(rule.terms.map((old, i) => (i === index ? next : old)))
                        }
                        onRemove={() => {
                          // Removing the first condition of an alternative hands its place to the next one.
                          const next = rule.terms[index + 1];
                          setTerms(
                            rule.terms
                              .map((old, i) =>
                                i === index + 1 && term.startsBlock && next && !next.startsBlock
                                  ? { ...old, startsBlock: true }
                                  : old
                              )
                              .filter((_, i) => i !== index)
                          );
                        }}
                        onEnter={() => {
                          if (isTermComplete(term)) {
                            addTerm(undefined, index + 1);
                          }
                        }}
                      />
                      {blocksMode &&
                        (index === rule.terms.length - 1 || rule.terms[index + 1]?.startsBlock) && (
                          <button
                            type="button"
                            class="btn btn--ghost btn--small alt-add"
                            onClick={() => addTerm(undefined, index + 1)}
                          >
                            <Icon name="plus" />
                            {t('altAddCondition')}
                          </button>
                        )}
                    </div>
                  );
                })}
                <div class="group__add">
                  {blocksMode ? (
                    <button
                      type="button"
                      class="btn"
                      onClick={() => addTerm(undefined, rule.terms.length, true)}
                    >
                      <Icon name="plus" />
                      {t('altAdd')}
                    </button>
                  ) : (
                    <button type="button" class="btn btn--ghost" onClick={() => addTerm()}>
                      <Icon name="plus" />
                      {t('addCondition')}
                    </button>
                  )}
                  {quick.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      class="chip"
                      title={t(`${chip.key}Hint` as MessageKey)}
                      onClick={() => {
                        setTerms([...rule.terms.filter(isTermComplete), ...chip.terms]);
                        if (chip.terms.length > 1) {
                          updateRule({
                            match: 'all',
                            terms: [...rule.terms.filter(isTermComplete), ...chip.terms],
                          });
                        }
                      }}
                    >
                      {t(chip.key)}
                    </button>
                  ))}
                </div>
                {blocksMode && <p class="hint">{t('altHelp')}</p>}
                {rule.terms.some((term) => term.field === 'header') && (
                  <p class="hint">{t('headerHelp')}</p>
                )}
                {rule.terms.some((term) => term.field === 'body') && (
                  <p class="hint">{t('bodyHelp')}</p>
                )}
              </>
            )}
            <datalist id="header-names">
              {[...new Set([...COMMON_HEADERS, ...(capabilities?.customHeaders ?? [])])].map(
                (name) => (
                  <option key={name} value={name} />
                )
              )}
            </datalist>
          </section>

          <section class="group" aria-labelledby="group-then">
            <div class="group__head">
              <h2 id="group-then">{t('groupThen')}</h2>
            </div>
            {actionsLocked ? (
              <Notice tone="info">{t('lock_unknownAction')}</Notice>
            ) : (
              <>
                {rule.actions.map((action, index) => (
                  <ActionRow
                    key={index}
                    action={action}
                    index={index}
                    count={rule.actions.length}
                    accountId={accountId}
                    available={availableActions}
                    autoFocus={focusAction === index}
                    issue={issueFor('action', index)}
                    onChange={(next) =>
                      setActions(rule.actions.map((old, i) => (i === index ? next : old)))
                    }
                    onRemove={() => setActions(rule.actions.filter((_, i) => i !== index))}
                    onMove={(step) => {
                      const to = index + step;
                      if (to < 0 || to >= rule.actions.length) {
                        return;
                      }
                      const next = [...rule.actions];
                      const [moved] = next.splice(index, 1);
                      next.splice(to, 0, moved!);
                      setActions(next);
                    }}
                  />
                ))}
                <div class="group__add">
                  <button type="button" class="btn btn--ghost" onClick={addAction}>
                    <Icon name="plus" />
                    {t('addAction')}
                  </button>
                </div>
                {lockedTypes.length > 0 && <p class="hint">{t('actionsLockedHint')}</p>}
              </>
            )}
          </section>

          <details class="group group--fold">
            <summary>
              <h2>{t('groupWhen')}</h2>
              <span class="muted">{triggerSummary(triggers)}</span>
            </summary>
            <label class="check">
              <input
                type="checkbox"
                checked={triggers.incoming !== 'off'}
                onChange={(event) =>
                  setTriggers({ incoming: event.currentTarget.checked ? 'beforeJunk' : 'off' })
                }
              />
              {t('triggerIncoming')}
            </label>
            {triggers.incoming !== 'off' && (
              <select
                class="field field--indent"
                aria-label={t('triggerJunkOrder')}
                value={triggers.incoming}
                onChange={(event) =>
                  setTriggers({ incoming: event.currentTarget.value as Triggers['incoming'] })
                }
              >
                <option value="beforeJunk">{t('triggerBeforeJunk')}</option>
                <option value="afterJunk">{t('triggerAfterJunk')}</option>
              </select>
            )}
            <label class="check">
              <input
                type="checkbox"
                checked={triggers.manual}
                onChange={(event) => setTriggers({ manual: event.currentTarget.checked })}
              />
              {t('triggerManual')}
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={triggers.periodic}
                onChange={(event) => setTriggers({ periodic: event.currentTarget.checked })}
              />
              {t('triggerPeriodic', { minutes: capabilities?.periodicMinutes ?? 10 })}
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={triggers.archive}
                onChange={(event) => setTriggers({ archive: event.currentTarget.checked })}
              />
              {t('triggerArchive')}
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={triggers.afterSend}
                onChange={(event) => setTriggers({ afterSend: event.currentTarget.checked })}
              />
              {t('triggerAfterSend')}
            </label>
            <p class="hint">{t('triggerHelp')}</p>
          </details>

          <details class="group group--fold" open={current.project !== ''}>
            <summary>
              <h2>{t('projectLabel')}</h2>
              <span class="muted">{current.project || t('projectPlaceholder')}</span>
            </summary>
            <div class="project-field">
              <label for="rule-project">{t('projectLabel')}</label>
              <input
                id="rule-project"
                class="field"
                type="text"
                list="project-names"
                maxLength={60}
                value={current.project}
                placeholder={t('projectPlaceholder')}
                onInput={(event) => update({ project: event.currentTarget.value })}
              />
              <datalist id="project-names">
                {projectNames(projects.value, accountId).map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <p class="hint">{t('projectHelp')}</p>
          </details>

          <details class="group group--fold" open={lifetime !== 'permanent'}>
            <summary>
              <h2>{t('groupLifetime')}</h2>
              <span class="muted">{t(`lifetime_${lifetime}` as MessageKey)}</span>
            </summary>
            <div class="segmented" role="group" aria-label={t('groupLifetime')}>
              {(['permanent', 'until', 'once'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={lifetime === option}
                  onClick={() => {
                    setLifetime(option);
                    if (option === 'until' && !current.expiry) {
                      const inAMonth = new Date(Date.now() + 30 * 86_400_000);
                      update({ expiry: { until: toIsoDate(inAMonth), then: 'disable' } });
                    }
                  }}
                >
                  {t(`lifetime_${option}` as MessageKey)}
                </button>
              ))}
            </div>
            {lifetime === 'until' && (
              <div class="lifetime">
                <div class="lifetime__quick" role="group" aria-label={t('lifetimeQuick')}>
                  {[1, 7, 14, 30, 90].map((days) => {
                    const until = toIsoDate(new Date(Date.now() + days * 86_400_000));
                    return (
                      <button
                        key={days}
                        type="button"
                        class="chip"
                        aria-pressed={current.expiry?.until === until}
                        onClick={() =>
                          update({ expiry: { until, then: current.expiry?.then ?? 'disable' } })
                        }
                      >
                        {plural('lifetimeDays', days)}
                      </button>
                    );
                  })}
                </div>
                <label>
                  {t('lifetimeLastDay')}
                  <input
                    class="field"
                    type="date"
                    min={toIsoDate(new Date())}
                    value={current.expiry?.until ?? ''}
                    onInput={(event) => {
                      // While a date is being typed the field reports an empty value;
                      // writing that back would wipe what was typed so far.
                      const until = event.currentTarget.value;
                      if (until) {
                        update({ expiry: { until, then: current.expiry?.then ?? 'disable' } });
                      }
                    }}
                  />
                </label>
                <label>
                  {t('lifetimeAfterwards')}
                  <select
                    class="field"
                    value={current.expiry?.then ?? 'disable'}
                    onChange={(event) =>
                      update({
                        expiry: {
                          until: current.expiry?.until ?? '',
                          then: event.currentTarget.value as Expiry['then'],
                        },
                      })
                    }
                  >
                    <option value="disable">{t('lifetimeDisable')}</option>
                    <option value="delete">{t('lifetimeDelete')}</option>
                  </select>
                </label>
                <p class="hint">{t('lifetimeUntilHelp')}</p>
              </div>
            )}
            {lifetime === 'once' && <p class="hint">{t('lifetimeOnceHelp')}</p>}
          </details>

          <p class="hint editor__native">
            <Icon name="info" size={14} />
            {t('nativeFilterNote')}
          </p>
        </form>

        <PreviewPanel
          channel="editor"
          accountId={accountId}
          rule={previewRule}
          current={rule}
          ignoredTerms={ignoredTerms}
          folders={current.previewFolders}
          onFoldersChange={(previewFolders) => update({ previewFolders })}
        />
      </div>

      <footer class="editor__foot">
        <span class="muted">{t('editorShortcuts')}</span>
        <span class="toolbar__spacer" />
        {dirty && current.original && (
          <button
            type="button"
            class="btn"
            onClick={() => update({ rule: toRule(current.original!) })}
          >
            {t('discardChanges')}
          </button>
        )}
        {lifetime !== 'once' && (
          <button type="button" class="btn" onClick={() => run(false)}>
            <Icon name="play" />
            {t('runNowEllipsis')}
          </button>
        )}
      </footer>
    </div>
  );
}
