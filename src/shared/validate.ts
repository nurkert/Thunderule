/**
 * Rule validation and automatic naming. Everything here is pure, so the
 * editor, the import and the tests share one definition of "a valid rule".
 */
import { describeRule, segmentsToText } from './describe';
import type { DescribeContext, Phrases } from './describe';
import { ACTION_META, isActionComplete, isEmailAddress, isTermComplete } from './fields';
import type { FieldOperators, Rule } from './model';

export type IssueCode =
  | 'noTerms'
  | 'termIncomplete'
  | 'operatorUnavailable'
  | 'invalidHeader'
  | 'noActions'
  | 'actionIncomplete'
  | 'folderMissing'
  | 'invalidAddress'
  | 'moveAndDelete'
  | 'alternativesSendTwice'
  | 'duplicateName';

export interface Issue {
  code: IssueCode;
  severity: 'error' | 'warning';
  /** Which condition or action the issue belongs to. */
  part?: { kind: 'term' | 'action'; index: number };
}

export interface ValidateOptions {
  /** Operators the account supports for this rule's triggers. */
  operators?: FieldOperators;
  /** Names of the other rules in the same account. */
  otherNames?: string[];
}

const HEADER_NAME = /^[\x21-\x39\x3b-\x7e]+$/;

export function validateRule(rule: Rule, options: ValidateOptions = {}): Issue[] {
  const issues: Issue[] = [];
  const error = (code: IssueCode, part?: Issue['part']): void => {
    issues.push({ code, severity: 'error', part });
  };

  if (!rule.lock || rule.lock === 'unknownAction') {
    if (rule.match !== 'everything') {
      if (!rule.terms.length) {
        error('noTerms');
      }
      rule.terms.forEach((term, index) => {
        const part = { kind: 'term' as const, index };
        if (
          term.field === 'header' &&
          term.header?.trim() &&
          !HEADER_NAME.test(term.header.trim())
        ) {
          error('invalidHeader', part);
        } else if (!isTermComplete(term)) {
          error('termIncomplete', part);
        } else if (
          options.operators &&
          term.field !== 'custom' &&
          !options.operators[term.field]?.includes(term.op)
        ) {
          error('operatorUnavailable', part);
        }
      });
    }
  }

  if (rule.lock !== 'unknownAction' && rule.lock !== 'unparseable') {
    if (!rule.actions.length) {
      error('noActions');
    }
    rule.actions.forEach((action, index) => {
      const part = { kind: 'action' as const, index };
      const param = ACTION_META[action.type].param;
      if (param === 'folder' && action.folder?.missing) {
        error('folderMissing', part);
      } else if (param === 'address' && action.value && !isEmailAddress(action.value)) {
        error('invalidAddress', part);
      } else if (!isActionComplete(action)) {
        error('actionIncomplete', part);
      }
    });
    const types = new Set(rule.actions.map((action) => action.type));
    if (types.has('move') && types.has('delete')) {
      issues.push({ code: 'moveAndDelete', severity: 'warning' });
    }
    // Alternatives are separate filters: a message that fits two of them is handled twice.
    const stopsAfterFirst = types.has('move') || types.has('delete') || types.has('stop');
    if (
      rule.match === 'blocks' &&
      rule.terms.some((term) => term.startsBlock) &&
      (types.has('forward') || types.has('reply')) &&
      !stopsAfterFirst
    ) {
      issues.push({ code: 'alternativesSendTwice', severity: 'warning' });
    }
  }

  const name = rule.name.trim();
  if (name && options.otherNames?.includes(name)) {
    error('duplicateName');
  }
  return issues;
}

export function hasErrors(issues: Issue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}

/** Makes a name unique by appending " 2", " 3", … */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(base)) {
    return base;
  }
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!names.has(candidate)) {
      return candidate;
    }
  }
}

const MAX_NAME = 60;

function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * A short name for a rule the user did not name: the first condition's value
 * and where the mail goes, e.g. "news@example.org → Newsletter".
 */
export function suggestName(rule: Rule, phrases: Phrases, context: DescribeContext = {}): string {
  const term = rule.terms.find(
    (candidate) => typeof candidate.value === 'string' && candidate.value
  );
  const subject = rule.match === 'everything' ? phrases.always.replace(/:$/, '') : term?.value;
  const folder = rule.actions.find((action) => action.folder?.name || action.folder?.path)?.folder;
  const target = folder?.name || folder?.path.replace(/^\//, '');
  if (subject && target) {
    return shorten(`${subject} → ${target}`, MAX_NAME);
  }
  const sentence = segmentsToText(describeRule(rule, phrases, { ...context, maxTerms: 1 }));
  return shorten(sentence.replace(/[.]$/, ''), MAX_NAME);
}
