import { describe, expect, it } from 'vitest';
import {
  ACTION_META,
  FIELD_META,
  defaultAction,
  defaultValue,
  isActionComplete,
  isDangerous,
  isEmailAddress,
  isTermComplete,
  operatorsFor,
  removesFromFolder,
  retargetTerm,
  valueKind,
} from '../../src/shared/fields';
import { ACTION_TYPES, FIELDS, OPERATORS } from '../../src/shared/model';
import type { Action, FieldId, FieldOperators, OperatorId, Term } from '../../src/shared/model';

const term = (field: FieldId, op: OperatorId, value: Term['value'], header?: string): Term => ({
  field,
  op,
  value,
  ...(header !== undefined ? { header } : {}),
});

describe('valueKind', () => {
  it('reads the value kind from the field', () => {
    expect(valueKind({ field: 'from', op: 'contains' })).toBe('text');
    expect(valueKind({ field: 'date', op: 'before' })).toBe('date');
    expect(valueKind({ field: 'size', op: 'greaterThan' })).toBe('number');
    expect(valueKind({ field: 'ageInDays', op: 'greaterThan' })).toBe('number');
    expect(valueKind({ field: 'priority', op: 'is' })).toBe('priority');
    expect(valueKind({ field: 'status', op: 'is' })).toBe('status');
    expect(valueKind({ field: 'tag', op: 'contains' })).toBe('tag');
    expect(valueKind({ field: 'junkStatus', op: 'is' })).toBe('junk');
    expect(valueKind({ field: 'hasAttachment', op: 'is' })).toBe('none');
  });

  it('isEmpty and isNotEmpty never take a value, whatever the field', () => {
    for (const field of FIELDS) {
      expect(valueKind({ field, op: 'isEmpty' })).toBe('none');
      expect(valueKind({ field, op: 'isNotEmpty' })).toBe('none');
    }
  });

  it('address book operators pick an address book, whatever the field', () => {
    expect(valueKind({ field: 'from', op: 'inAddressBook' })).toBe('addressBook');
    expect(valueKind({ field: 'toOrCc', op: 'notInAddressBook' })).toBe('addressBook');
  });

  it('has metadata for every field including unknown', () => {
    for (const field of [...FIELDS, 'unknown' as const]) {
      expect(FIELD_META[field]).toBeDefined();
    }
  });
});

describe('defaultValue', () => {
  it('gives sensible defaults per kind', () => {
    expect(defaultValue('number')).toBe(30);
    expect(defaultValue('priority')).toBe('high');
    expect(defaultValue('status')).toBe('read');
    expect(defaultValue('junk')).toBe('junk');
    expect(defaultValue('none')).toBeNull();
    expect(defaultValue('text')).toBe('');
    expect(defaultValue('date')).toBe('');
  });
});

describe('isTermComplete', () => {
  it('accepts a filled text term and rejects empty or blank values', () => {
    expect(isTermComplete(term('from', 'contains', '@heise.de'))).toBe(true);
    expect(isTermComplete(term('from', 'contains', ''))).toBe(false);
    expect(isTermComplete(term('from', 'contains', '   '))).toBe(false);
    expect(isTermComplete(term('from', 'contains', null))).toBe(false);
    expect(isTermComplete(term('from', 'contains', 5))).toBe(false);
  });

  it('rejects unknown fields and operators', () => {
    expect(isTermComplete(term('unknown', 'contains', 'x'))).toBe(false);
    expect(isTermComplete(term('from', 'unknown', 'x'))).toBe(false);
  });

  it('needs a header name for header terms', () => {
    expect(isTermComplete(term('header', 'contains', 'x'))).toBe(false);
    expect(isTermComplete(term('header', 'contains', 'x', '  '))).toBe(false);
    expect(isTermComplete(term('header', 'contains', 'x', 'List-Id'))).toBe(true);
    expect(isTermComplete(term('header', 'isEmpty', null, 'X-Spam'))).toBe(true);
    expect(isTermComplete(term('header', 'isEmpty', null))).toBe(false);
  });

  it('treats operators without a value as complete', () => {
    expect(isTermComplete(term('subject', 'isEmpty', null))).toBe(true);
    expect(isTermComplete(term('hasAttachment', 'is', null))).toBe(true);
  });

  it('validates numbers: finite and not negative', () => {
    expect(isTermComplete(term('size', 'greaterThan', 100))).toBe(true);
    expect(isTermComplete(term('size', 'greaterThan', 0))).toBe(true);
    expect(isTermComplete(term('size', 'greaterThan', -1))).toBe(false);
    expect(isTermComplete(term('size', 'greaterThan', Number.NaN))).toBe(false);
    expect(isTermComplete(term('size', 'greaterThan', Number.POSITIVE_INFINITY))).toBe(false);
    expect(isTermComplete(term('size', 'greaterThan', '100'))).toBe(false);
    expect(isTermComplete(term('size', 'greaterThan', null))).toBe(false);
  });

  it('validates dates by shape', () => {
    expect(isTermComplete(term('date', 'before', '2026-12-05'))).toBe(true);
    expect(isTermComplete(term('date', 'before', '5.12.2026'))).toBe(false);
    expect(isTermComplete(term('date', 'before', ''))).toBe(false);
    expect(isTermComplete(term('date', 'before', 20261205))).toBe(false);
  });

  it('accepts selected states', () => {
    expect(isTermComplete(term('status', 'is', 'read'))).toBe(true);
    expect(isTermComplete(term('priority', 'is', 'high'))).toBe(true);
    expect(isTermComplete(term('junkStatus', 'is', 'junk'))).toBe(true);
    expect(isTermComplete(term('tag', 'contains', '$label1'))).toBe(true);
    expect(isTermComplete(term('from', 'inAddressBook', 'moz-abdirectory://abook.sqlite'))).toBe(
      true
    );
    expect(isTermComplete(term('from', 'inAddressBook', ''))).toBe(false);
  });

  it('rejects dates that do not exist, such as 2026-02-31 or 2026-13-45', () => {
    expect(isTermComplete(term('date', 'before', '2026-02-31'))).toBe(false);
    expect(isTermComplete(term('date', 'before', '2026-13-45'))).toBe(false);
  });

  it('rejects values that are not a known priority or status', () => {
    expect(isTermComplete(term('priority', 'is', 'banana'))).toBe(false);
    expect(isTermComplete(term('status', 'is', 'banana'))).toBe(false);
  });
});

describe('operatorsFor', () => {
  const capabilities = {
    incoming: { from: ['contains'] } as FieldOperators,
    manual: { from: ['contains', 'matches'] } as FieldOperators,
  };

  it('uses the stricter incoming set unless the rule never runs on incoming mail', () => {
    expect(operatorsFor(capabilities, { incoming: 'beforeJunk' })).toBe(capabilities.incoming);
    expect(operatorsFor(capabilities, { incoming: 'afterJunk' })).toBe(capabilities.incoming);
    expect(operatorsFor(capabilities, { incoming: 'off' })).toBe(capabilities.manual);
  });
});

describe('retargetTerm', () => {
  const ops: FieldOperators = {
    from: ['contains', 'is', 'endsWith', 'isEmpty'],
    subject: ['contains', 'is', 'beginsWith', 'isEmpty'],
    header: ['contains', 'is'],
    date: ['before', 'after', 'is'],
    size: ['greaterThan', 'lessThan', 'is'],
    ageInDays: ['greaterThan', 'lessThan'],
    hasAttachment: ['is', 'isNot'],
    status: ['is', 'isNot'],
    priority: ['is', 'isNot', 'higherThan'],
    tag: ['contains', 'isEmpty'],
  };

  it('keeps operator and value between fields of the same kind', () => {
    expect(retargetTerm(term('from', 'is', 'a@b.de'), 'subject', ops)).toEqual({
      field: 'subject',
      op: 'is',
      value: 'a@b.de',
    });
  });

  it('falls back to the default operator of the target when the old one is not allowed', () => {
    const next = retargetTerm(term('from', 'endsWith', '@b.de'), 'subject', ops);
    expect(next.op).toBe('contains');
    expect(next.field).toBe('subject');
  });

  it('resets the value when the value kind changes', () => {
    expect(retargetTerm(term('from', 'contains', 'x'), 'size', ops)).toEqual({
      field: 'size',
      op: 'greaterThan',
      value: 30,
    });
    expect(retargetTerm(term('size', 'greaterThan', 500), 'subject', ops)).toEqual({
      field: 'subject',
      op: 'contains',
      value: '',
    });
    expect(retargetTerm(term('from', 'contains', 'x'), 'hasAttachment', ops)).toEqual({
      field: 'hasAttachment',
      op: 'is',
      value: null,
    });
    expect(retargetTerm(term('from', 'contains', 'x'), 'date', ops)).toEqual({
      field: 'date',
      op: 'before',
      value: '',
    });
  });

  it('keeps numbers between number fields', () => {
    const next = retargetTerm(term('size', 'lessThan', 500), 'ageInDays', ops);
    expect(next).toEqual({ field: 'ageInDays', op: 'lessThan', value: 500 });
  });

  it('resets state values between different state kinds that share an operator', () => {
    expect(retargetTerm(term('priority', 'is', 'low'), 'status', ops).value).toBe('read');
    expect(retargetTerm(term('status', 'is', 'new'), 'priority', ops).value).toBe('high');
  });

  it('gives header terms a header name and drops it again elsewhere', () => {
    expect(retargetTerm(term('from', 'contains', 'x'), 'header', ops).header).toBe('List-Id');
    expect(retargetTerm(term('header', 'contains', 'x', 'X-Spam'), 'header', ops).header).toBe(
      'X-Spam'
    );
    const away = retargetTerm(term('header', 'contains', 'x', 'X-Spam'), 'from', ops);
    expect('header' in away).toBe(false);
  });

  it('drops a stale value when going from a valueless operator to one that needs a value', () => {
    const next = retargetTerm(term('from', 'isEmpty', null), 'subject', {
      subject: ['contains'],
    });
    expect(next).toEqual({ field: 'subject', op: 'contains', value: '' });
  });

  it('survives a field without operators', () => {
    const next = retargetTerm(term('from', 'contains', 'x'), 'body', {});
    expect(next.field).toBe('body');
    expect(next.op).toBe('contains');
  });

  it('does not mutate its input', () => {
    const input = term('from', 'is', 'x');
    retargetTerm(input, 'size', ops);
    expect(input).toEqual({ field: 'from', op: 'is', value: 'x' });
  });

  it('only produces operators the target field allows (when it allows any)', () => {
    for (const from of FIELDS) {
      for (const to of FIELDS) {
        const allowed: FieldOperators = { [to]: ['is', 'isNot'] };
        const next = retargetTerm({ field: from, op: 'contains', value: 'x' }, to, allowed);
        expect(['is', 'isNot']).toContain(next.op);
      }
    }
  });
});

describe('actions', () => {
  it('has metadata for every action type', () => {
    for (const type of [...ACTION_TYPES, 'unknown' as const]) {
      expect(ACTION_META[type]).toBeDefined();
    }
  });

  it('flags delete, forward, reply and POP delete as dangerous, nothing else', () => {
    const dangerous = ACTION_TYPES.filter((type) => isDangerous({ type }));
    expect([...dangerous].sort()).toEqual(['delete', 'deleteFromPop', 'forward', 'reply']);
  });

  it('knows which actions take mail out of its folder', () => {
    expect(removesFromFolder([{ type: 'move' }])).toBe(true);
    expect(removesFromFolder([{ type: 'markRead' }, { type: 'delete' }])).toBe(true);
    expect(removesFromFolder([{ type: 'copy' }, { type: 'tag' }, { type: 'stop' }])).toBe(false);
    expect(removesFromFolder([])).toBe(false);
  });
});

describe('isEmailAddress', () => {
  it('accepts ordinary addresses and trims whitespace', () => {
    expect(isEmailAddress('max@example.org')).toBe(true);
    expect(isEmailAddress('  max.muster+tag@sub.example.co.uk ')).toBe(true);
  });

  it('rejects things that are not a bare address', () => {
    for (const bad of [
      '',
      '   ',
      'max',
      'max@',
      '@example.org',
      'max@example',
      'max @example.org',
      'max@@example.org',
      'Max <max@example.org>',
      'a@b.de, c@d.de',
      'a@b.de;c@d.de',
    ]) {
      expect(isEmailAddress(bad), bad).toBe(false);
    }
  });

  it('rejects non-strings', () => {
    for (const bad of [undefined, null, 42, {}, ['a@b.de']]) {
      expect(isEmailAddress(bad)).toBe(false);
    }
  });
});

describe('isActionComplete', () => {
  const folder = { accountId: 'a', path: 'INBOX/News' };

  it('needs a present folder for move and copy', () => {
    expect(isActionComplete({ type: 'move', folder })).toBe(true);
    const byUri = { accountId: 'a', path: '', uri: 'imap://x' };
    expect(isActionComplete({ type: 'copy', folder: byUri })).toBe(true);
    expect(isActionComplete({ type: 'move' })).toBe(false);
    expect(isActionComplete({ type: 'move', value: '' })).toBe(false);
    expect(isActionComplete({ type: 'move', folder: { accountId: 'a', path: '' } })).toBe(false);
    expect(isActionComplete({ type: 'move', folder: { ...folder, missing: true } })).toBe(false);
  });

  it('needs a valid address for forward', () => {
    expect(isActionComplete({ type: 'forward', value: 'a@b.de' })).toBe(true);
    expect(isActionComplete({ type: 'forward', value: 'nope' })).toBe(false);
    expect(isActionComplete({ type: 'forward', value: '' })).toBe(false);
    expect(isActionComplete({ type: 'forward' })).toBe(false);
  });

  it('needs text for tag, priority and reply', () => {
    expect(isActionComplete({ type: 'tag', value: '$label1' })).toBe(true);
    expect(isActionComplete({ type: 'tag', value: '' })).toBe(false);
    expect(isActionComplete({ type: 'tag', value: 5 })).toBe(false);
    expect(isActionComplete({ type: 'priority', value: 'high' })).toBe(true);
    expect(isActionComplete({ type: 'reply', value: 'mailbox://template' })).toBe(true);
    expect(isActionComplete({ type: 'reply', value: '' })).toBe(false);
  });

  it('junk score must be exactly 0 or 100', () => {
    expect(isActionComplete({ type: 'junkScore', value: 0 })).toBe(true);
    expect(isActionComplete({ type: 'junkScore', value: 100 })).toBe(true);
    expect(isActionComplete({ type: 'junkScore', value: 50 })).toBe(false);
    expect(isActionComplete({ type: 'junkScore', value: '100' })).toBe(false);
    expect(isActionComplete({ type: 'junkScore' })).toBe(false);
  });

  it('parameterless actions are complete, unknown never is', () => {
    const plain = ['markRead', 'markUnread', 'star', 'delete', 'stop', 'ignoreThread'] as const;
    for (const type of plain) {
      expect(isActionComplete({ type })).toBe(true);
    }
    expect(isActionComplete({ type: 'unknown' })).toBe(false);
  });

  it('rejects a priority action whose value is not a known priority', () => {
    expect(isActionComplete({ type: 'priority', value: 'banana' })).toBe(false);
  });
});

describe('defaultAction', () => {
  it('produces a sensible starting point for every type', () => {
    expect(defaultAction('priority')).toEqual({
      type: 'priority',
      value: 'high',
    });
    expect(defaultAction('junkScore')).toEqual({
      type: 'junkScore',
      value: 100,
    });
    expect(defaultAction('markRead')).toEqual({ type: 'markRead' });
    expect(defaultAction('stop')).toEqual({ type: 'stop' });
    expect(defaultAction('move')).toMatchObject({ type: 'move' });
    expect(defaultAction('tag')).toEqual({ type: 'tag', value: '' });
  });

  it('never starts out half-valid: parameter actions are incomplete until filled in', () => {
    for (const type of ACTION_TYPES) {
      const action: Action = defaultAction(type);
      expect(action.type).toBe(type);
      const needsInput = ['folder', 'tag', 'address', 'template', 'text'].includes(
        ACTION_META[type].param
      );
      expect(isActionComplete(action), type).toBe(!needsInput);
    }
  });
});

describe('field and operator tables', () => {
  it('every field default operator is a known operator', () => {
    for (const field of FIELDS) {
      expect(OPERATORS as readonly string[]).toContain(FIELD_META[field].defaultOp);
    }
  });
});
