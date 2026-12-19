/**
 * Static knowledge about condition fields and actions: how their values are
 * edited, which defaults make sense, and when an entry is complete.
 */
import { isIsoDate } from './expiry';
import { PRIORITIES, STATUSES } from './model';
import type {
  Action,
  ActionType,
  Capabilities,
  FieldId,
  FieldOperators,
  OperatorId,
  Term,
  Triggers,
} from './model';

export type ValueKind =
  'text' | 'date' | 'number' | 'priority' | 'status' | 'tag' | 'junk' | 'addressBook' | 'none';

export type FieldGroup = 'people' | 'content' | 'time' | 'state' | 'other';

interface FieldMeta {
  group: FieldGroup;
  kind: ValueKind;
  defaultOp: OperatorId;
}

export const FIELD_META: Record<FieldId, FieldMeta> = {
  from: { group: 'people', kind: 'text', defaultOp: 'contains' },
  to: { group: 'people', kind: 'text', defaultOp: 'contains' },
  cc: { group: 'people', kind: 'text', defaultOp: 'contains' },
  toOrCc: { group: 'people', kind: 'text', defaultOp: 'contains' },
  allAddresses: { group: 'people', kind: 'text', defaultOp: 'contains' },
  subject: { group: 'content', kind: 'text', defaultOp: 'contains' },
  body: { group: 'content', kind: 'text', defaultOp: 'contains' },
  header: { group: 'content', kind: 'text', defaultOp: 'contains' },
  date: { group: 'time', kind: 'date', defaultOp: 'before' },
  ageInDays: { group: 'time', kind: 'number', defaultOp: 'greaterThan' },
  size: { group: 'time', kind: 'number', defaultOp: 'greaterThan' },
  status: { group: 'state', kind: 'status', defaultOp: 'is' },
  priority: { group: 'state', kind: 'priority', defaultOp: 'is' },
  tag: { group: 'state', kind: 'tag', defaultOp: 'contains' },
  hasAttachment: { group: 'state', kind: 'none', defaultOp: 'is' },
  junkStatus: { group: 'state', kind: 'junk', defaultOp: 'is' },
  junkPercent: { group: 'other', kind: 'number', defaultOp: 'greaterThan' },
  junkScoreOrigin: { group: 'other', kind: 'text', defaultOp: 'is' },
  custom: { group: 'other', kind: 'text', defaultOp: 'is' },
  unknown: { group: 'other', kind: 'text', defaultOp: 'contains' },
};

export const FIELD_GROUPS: FieldGroup[] = ['people', 'content', 'time', 'state', 'other'];

/** Fields whose values are plain text and read "<field> <operator> <value>". */
export const TEXT_FIELDS = [
  'from',
  'to',
  'cc',
  'toOrCc',
  'allAddresses',
  'subject',
  'body',
  'header',
] as const satisfies readonly FieldId[];

/** How the value of a term is edited, given its field and operator. */
export function valueKind(term: Pick<Term, 'field' | 'op'>): ValueKind {
  if (term.op === 'isEmpty' || term.op === 'isNotEmpty') {
    return 'none';
  }
  if (term.op === 'inAddressBook' || term.op === 'notInAddressBook') {
    return 'addressBook';
  }
  return FIELD_META[term.field].kind;
}

export function defaultValue(kind: ValueKind): Term['value'] {
  switch (kind) {
    case 'number':
      return 30;
    case 'priority':
      return 'high';
    case 'status':
      return 'read';
    case 'junk':
      return 'junk';
    case 'none':
      return null;
    default:
      return '';
  }
}

export function isTermComplete(term: Term): boolean {
  if (term.field === 'unknown' || term.op === 'unknown') {
    return false;
  }
  if (term.field === 'header' && !term.header?.trim()) {
    return false;
  }
  const kind = valueKind(term);
  if (kind === 'none') {
    return true;
  }
  if (kind === 'number') {
    return typeof term.value === 'number' && Number.isFinite(term.value) && term.value >= 0;
  }
  if (kind === 'date') {
    return isIsoDate(term.value);
  }
  if (kind === 'priority') {
    return (PRIORITIES as readonly unknown[]).includes(term.value);
  }
  if (kind === 'status') {
    return (STATUSES as readonly unknown[]).includes(term.value);
  }
  if (kind === 'junk') {
    return term.value === 'junk' || term.value === 'notJunk';
  }
  return typeof term.value === 'string' && term.value.trim() !== '';
}

/** Operators valid for a rule, which depends on whether it runs on incoming mail. */
export function operatorsFor(
  capabilities: Pick<Capabilities, 'incoming' | 'manual'>,
  triggers: Pick<Triggers, 'incoming'>
): FieldOperators {
  return triggers.incoming === 'off' ? capabilities.manual : capabilities.incoming;
}

/** Re-targets a term at another field, keeping operator and value when they still fit. */
export function retargetTerm(term: Term, field: FieldId, operators: FieldOperators): Term {
  const allowed = operators[field] ?? [];
  const meta = FIELD_META[field];
  const op = allowed.includes(term.op)
    ? term.op
    : allowed.includes(meta.defaultOp)
      ? meta.defaultOp
      : (allowed[0] ?? meta.defaultOp);
  const next: Term = { field, op, value: term.value };
  if (field === 'header') {
    next.header = term.header ?? 'List-Id';
  }
  const kind = valueKind(next);
  if (kind !== valueKind(term) || FIELD_META[term.field].kind !== meta.kind) {
    next.value = defaultValue(kind);
  }
  return next;
}

export type ActionParam =
  'folder' | 'tag' | 'priority' | 'junk' | 'address' | 'template' | 'text' | 'none';
export type ActionGroup = 'organize' | 'mark' | 'flow' | 'danger' | 'pop' | 'other';

interface ActionMeta {
  param: ActionParam;
  group: ActionGroup;
}

export const ACTION_META: Record<ActionType, ActionMeta> = {
  move: { param: 'folder', group: 'organize' },
  copy: { param: 'folder', group: 'organize' },
  tag: { param: 'tag', group: 'organize' },
  markRead: { param: 'none', group: 'mark' },
  markUnread: { param: 'none', group: 'mark' },
  star: { param: 'none', group: 'mark' },
  priority: { param: 'priority', group: 'mark' },
  junkScore: { param: 'junk', group: 'mark' },
  ignoreThread: { param: 'none', group: 'flow' },
  ignoreSubthread: { param: 'none', group: 'flow' },
  watchThread: { param: 'none', group: 'flow' },
  stop: { param: 'none', group: 'flow' },
  delete: { param: 'none', group: 'danger' },
  forward: { param: 'address', group: 'danger' },
  reply: { param: 'template', group: 'danger' },
  deleteFromPop: { param: 'none', group: 'pop' },
  leaveOnPop: { param: 'none', group: 'pop' },
  fetchBodyFromPop: { param: 'none', group: 'pop' },
  custom: { param: 'text', group: 'other' },
  unknown: { param: 'none', group: 'other' },
};

export const ACTION_GROUPS: ActionGroup[] = ['organize', 'mark', 'flow', 'pop', 'danger'];

/** Actions that can lose mail or send it elsewhere; the UI asks before adding them. */
export const DANGEROUS_ACTIONS: readonly ActionType[] = [
  'delete',
  'forward',
  'reply',
  'deleteFromPop',
];

/** Actions that take a message out of the folder it arrived in. */
export const REMOVING_ACTIONS: readonly ActionType[] = ['move', 'delete'];

export function isDangerous(action: Pick<Action, 'type'>): boolean {
  return DANGEROUS_ACTIONS.includes(action.type);
}

export function removesFromFolder(actions: Pick<Action, 'type'>[]): boolean {
  return actions.some((action) => REMOVING_ACTIONS.includes(action.type));
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function isEmailAddress(value: unknown): boolean {
  return typeof value === 'string' && EMAIL.test(value.trim());
}

export function isActionComplete(action: Action): boolean {
  switch (ACTION_META[action.type].param) {
    case 'folder':
      return (
        !!action.folder && !action.folder.missing && !!(action.folder.path || action.folder.uri)
      );
    case 'address':
      return isEmailAddress(action.value);
    case 'priority':
      return (PRIORITIES as readonly unknown[]).includes(action.value);
    case 'tag':
    case 'template':
    case 'text':
      return typeof action.value === 'string' && action.value !== '';
    case 'junk':
      return action.value === 0 || action.value === 100;
    case 'none':
      return action.type !== 'unknown';
  }
}

export function defaultAction(type: ActionType): Action {
  switch (ACTION_META[type].param) {
    case 'priority':
      return { type, value: 'high' };
    case 'junk':
      return { type, value: 100 };
    case 'none':
      return { type };
    default:
      return { type, value: '' };
  }
}
