/**
 * Turns a rule into a plain-language sentence:
 * "If the sender contains @example.org, then move to Newsletter."
 *
 * The result is a list of typed segments so the UI can set conditions and
 * actions apart typographically; `segmentsToText` flattens it for names,
 * tooltips and screen readers.
 */
import { blocksOf } from './alternatives';
import { ACTION_META, TEXT_FIELDS, isDangerous, valueKind } from './fields';
import type {
  Action,
  ActionType,
  FieldId,
  OperatorId,
  Priority,
  Rule,
  Status,
  Term,
} from './model';

export type SegmentKind =
  /** Scaffolding words: if, then, and, or. */
  | 'kw'
  /** Plain wording of a condition. */
  | 'text'
  /** A value the user chose (address, subject fragment, number). */
  | 'value'
  /** Wording of an action. */
  | 'verb'
  /** Where an action sends mail: a folder, a tag, an address. */
  | 'dest'
  /** Wording of an action that can lose or leak mail. */
  | 'danger'
  /** A value that is still missing. */
  | 'missing';

export interface Segment {
  kind: SegmentKind;
  text: string;
}

type TextField = (typeof TEXT_FIELDS)[number];

/**
 * Language-specific wording. Templates use {field}, {value} and {header};
 * everything outside the braces is rendered as written.
 */
export interface Phrases {
  lead: string;
  always: string;
  then: string;
  and: string;
  or: string;
  afterwards: string;
  listSeparator: string;
  /** Punctuation between the conditions and "then". */
  thenSeparator: string;
  end: string;
  more: (count: number) => string;
  noCondition: string;
  noAction: string;
  unknownTerm: string;
  unknownAction: string;
  lockedTerms: string;
  /** Shown in place of a folder that has not been chosen yet. */
  missingFolder: string;
  fields: Record<TextField, string>;
  /** Wording for text fields, keyed by operator. */
  textOps: Partial<Record<OperatorId, string>>;
  /**
   * Wording for all other fields, keyed by "field.operator". A key with the
   * suffix "#one" is used instead when the value is exactly 1.
   */
  special: Record<string, string>;
  actions: Record<Exclude<ActionType, 'junkScore' | 'unknown'>, string>;
  junk: { junk: string; notJunk: string };
  priority: Record<Priority, string>;
  status: Record<Status, string>;
  junkStatus: { junk: string; notJunk: string };
  formatDate: (isoDate: string) => string;
  formatSize: (kilobytes: number) => string;
}

export interface DescribeContext {
  /** Display name of a tag key such as "$label1". */
  tagName?: (key: string) => string;
  /** Display name of an address book URI. */
  addressBookName?: (uri: string) => string;
  /** Spell out at most this many conditions, then summarise the rest. */
  maxTerms?: number;
}

type SlotName = 'field' | 'value' | 'header';
const PLACEHOLDER = /\{(field|value|header)\}/g;

function fill(
  template: string,
  literal: SegmentKind,
  slots: Partial<Record<SlotName, Segment[]>>
): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (match.index > last) {
      out.push({ kind: literal, text: template.slice(last, match.index) });
    }
    out.push(...(slots[match[1] as SlotName] ?? []));
    last = match.index + match[0].length;
  }
  if (last < template.length) {
    out.push({ kind: literal, text: template.slice(last) });
  }
  return out;
}

function slot(text: string, kind: SegmentKind): Segment[] {
  return [text.trim() === '' ? { kind: 'missing', text: '…' } : { kind, text }];
}

function termValueText(term: Term, phrases: Phrases, context: DescribeContext): string {
  const { value } = term;
  switch (valueKind(term)) {
    case 'none':
      return '';
    case 'date':
      return typeof value === 'string' && value ? phrases.formatDate(value) : '';
    case 'number':
      if (typeof value !== 'number') {
        return '';
      }
      return term.field === 'size' ? phrases.formatSize(value) : String(value);
    case 'priority':
      return phrases.priority[value as Priority] ?? String(value ?? '');
    case 'status':
      return phrases.status[value as Status] ?? String(value ?? '');
    case 'junk':
      return value === 'junk' ? phrases.junkStatus.junk : phrases.junkStatus.notJunk;
    case 'tag':
      return value ? (context.tagName?.(String(value)) ?? String(value)) : '';
    case 'addressBook':
      return value ? (context.addressBookName?.(String(value)) ?? String(value)) : '';
    default:
      return value == null ? '' : String(value);
  }
}

export function describeTerm(
  term: Term,
  phrases: Phrases,
  context: DescribeContext = {}
): Segment[] {
  if (term.field === 'unknown' || term.op === 'unknown' || term.field === 'custom') {
    return [{ kind: 'text', text: phrases.unknownTerm }];
  }
  const value = slot(termValueText(term, phrases, context), 'value');
  // "1 Tag" instead of "1 Tage": a "#one" variant wins for the value 1.
  const specialKey = `${term.field}.${term.op}`;
  const special =
    (term.value === 1 ? phrases.special[`${specialKey}#one`] : undefined) ??
    phrases.special[specialKey];
  if (special) {
    return fill(special, 'text', { value });
  }
  const template = phrases.textOps[term.op];
  if (!template || !(TEXT_FIELDS as readonly FieldId[]).includes(term.field)) {
    return [{ kind: 'text', text: phrases.unknownTerm }];
  }
  const field = fill(phrases.fields[term.field as TextField], 'text', {
    header: slot(term.header ?? '', 'value'),
  });
  return fill(template, 'text', { field, value });
}

/** A reply template is stored as "<folder URI>?messageId=<id>&subject=<subject>". */
export function templateSubject(value: unknown): string {
  const match = /[?&]subject=(.*)$/.exec(typeof value === 'string' ? value : '');
  return match ? match[1]! : '';
}

export function describeAction(
  action: Action,
  phrases: Phrases,
  context: DescribeContext = {}
): Segment[] {
  if (action.type === 'unknown') {
    return [{ kind: 'verb', text: phrases.unknownAction }];
  }
  const literal: SegmentKind = isDangerous(action) ? 'danger' : 'verb';
  if (action.type === 'junkScore') {
    const junk = Number(action.value) >= 50;
    return [{ kind: literal, text: junk ? phrases.junk.junk : phrases.junk.notJunk }];
  }
  let value = '';
  switch (ACTION_META[action.type].param) {
    case 'folder':
      value = action.folder?.name || action.folder?.path || '';
      break;
    case 'tag':
      value = action.value ? (context.tagName?.(String(action.value)) ?? String(action.value)) : '';
      break;
    case 'priority':
      value = phrases.priority[action.value as Priority] ?? '';
      break;
    case 'template':
      value = templateSubject(action.value);
      break;
    case 'address':
    case 'text':
      value = action.value == null ? '' : String(action.value);
      break;
  }
  const missingFolder = ACTION_META[action.type].param === 'folder' && value.trim() === '';
  return fill(phrases.actions[action.type], literal, {
    value: missingFolder ? [{ kind: 'missing', text: phrases.missingFolder }] : slot(value, 'dest'),
  });
}

function join(items: Segment[][], connective: string, separator: string): Segment[] {
  const out: Segment[] = [];
  items.forEach((item, index) => {
    if (index > 0) {
      const last = index === items.length - 1;
      out.push(last ? { kind: 'kw', text: ` ${connective} ` } : { kind: 'text', text: separator });
    }
    out.push(...item);
  });
  return out;
}

/** "Stop" always reads last: it describes what happens after everything else. */
function describeActions(actions: Action[], phrases: Phrases, context: DescribeContext): Segment[] {
  const regular = actions.filter((action) => action.type !== 'stop');
  const stops = actions.some((action) => action.type === 'stop');
  const out = join(
    regular.map((action) => describeAction(action, phrases, context)),
    phrases.and,
    phrases.listSeparator
  );
  if (stops) {
    if (out.length) {
      out.push(
        { kind: 'text', text: phrases.listSeparator },
        { kind: 'kw', text: `${phrases.afterwards} ` }
      );
    }
    out.push({ kind: 'verb', text: phrases.actions.stop });
  }
  return out;
}

export function describeRule(
  rule: Pick<Rule, 'match' | 'terms' | 'actions' | 'lock'>,
  phrases: Phrases,
  context: DescribeContext = {}
): Segment[] {
  const actions: Segment[] = rule.actions.length
    ? describeActions(rule.actions, phrases, context)
    : [{ kind: 'missing', text: phrases.noAction }];

  if (rule.match === 'everything') {
    return [
      { kind: 'kw', text: `${phrases.always} ` },
      ...actions,
      { kind: 'text', text: phrases.end },
    ];
  }

  let conditions: Segment[];
  if (rule.lock === 'unparseable' || rule.lock === 'grouping' || rule.lock === 'mixedBoolean') {
    conditions = [{ kind: 'text', text: phrases.lockedTerms }];
  } else if (!rule.terms.length) {
    conditions = [{ kind: 'missing', text: phrases.noCondition }];
  } else if (rule.match === 'blocks') {
    // "(A and B) or C": brackets only around alternatives with several conditions.
    const blocks = blocksOf(rule);
    conditions = [];
    blocks.forEach((block, index) => {
      if (index > 0) {
        conditions.push({ kind: 'kw', text: ` ${phrases.or} ` });
      }
      const inner = join(
        block.map((term) => describeTerm(term, phrases, context)),
        phrases.and,
        phrases.listSeparator
      );
      const bracket = block.length > 1 && blocks.length > 1;
      conditions.push(
        ...(bracket ? [{ kind: 'text' as const, text: '(' }] : []),
        ...inner,
        ...(bracket ? [{ kind: 'text' as const, text: ')' }] : [])
      );
    });
  } else {
    const shown = rule.terms.slice(0, context.maxTerms ?? Infinity);
    const any = rule.match === 'any';
    conditions = join(
      shown.map((term) => describeTerm(term, phrases, context)),
      any ? phrases.or : phrases.and,
      any ? ` ${phrases.or} ` : phrases.listSeparator
    );
    const rest = rule.terms.length - shown.length;
    if (rest > 0) {
      conditions.push(
        { kind: 'kw', text: ` ${any ? phrases.or : phrases.and} ` },
        { kind: 'text', text: phrases.more(rest) }
      );
    }
  }

  return [
    { kind: 'kw', text: `${phrases.lead} ` },
    ...conditions,
    { kind: 'text', text: phrases.thenSeparator },
    { kind: 'kw', text: `${phrases.then} ` },
    ...actions,
    { kind: 'text', text: phrases.end },
  ];
}

export function segmentsToText(segments: Segment[]): string {
  return segments
    .map((segment) => segment.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}
