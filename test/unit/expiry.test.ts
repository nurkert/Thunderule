import { describe, expect, it } from 'vitest';
import {
  dueRules,
  daysLeft,
  isExpired,
  isIsoDate,
  pruneExpiry,
  renameExpiry,
  setExpiry,
  toIsoDate,
} from '../../src/shared/expiry';
import type { Expiry, ExpiryMap } from '../../src/shared/expiry';

const until = (date: string, then: Expiry['then'] = 'disable'): Expiry => ({ until: date, then });

describe('toIsoDate', () => {
  it('pads month and day and uses local calendar fields', () => {
    expect(toIsoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toIsoDate(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
    expect(toIsoDate(new Date(2028, 1, 29, 0, 0, 1))).toBe('2028-02-29');
  });

  it('does not shift the day through UTC conversion just after local midnight', () => {
    // 00:30 local is still the previous day in UTC for any zone east of Greenwich.
    expect(toIsoDate(new Date(2026, 5, 1, 0, 30))).toBe('2026-06-01');
    expect(toIsoDate(new Date(2026, 5, 30, 23, 30))).toBe('2026-06-30');
  });

  it('round-trips through isIsoDate', () => {
    for (const date of [new Date(2026, 0, 1), new Date(2027, 1, 28), new Date(2028, 1, 29)]) {
      expect(isIsoDate(toIsoDate(date))).toBe(true);
    }
  });
});

describe('isIsoDate', () => {
  it('accepts real calendar dates', () => {
    for (const ok of ['2026-12-31', '2026-01-01', '2028-02-29', '2000-02-29', '2026-04-30']) {
      expect(isIsoDate(ok), ok).toBe(true);
    }
  });

  it('rejects impossible dates', () => {
    for (const bad of [
      '2026-02-29',
      '2100-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-01-00',
      '2026-01-32',
    ]) {
      expect(isIsoDate(bad), bad).toBe(false);
    }
  });

  it('rejects malformed text and non-strings', () => {
    for (const bad of [
      '',
      '2026-1-1',
      '26-01-01',
      '2026/01/01',
      ' 2026-01-01',
      '2026-01-01T00:00',
      'today',
    ]) {
      expect(isIsoDate(bad), bad).toBe(false);
    }
    for (const bad of [null, undefined, 20260101, new Date(), {}]) {
      expect(isIsoDate(bad)).toBe(false);
    }
  });
});

describe('daysLeft', () => {
  it('is 0 on the last day, positive before and negative after', () => {
    expect(daysLeft('2026-06-15', '2026-06-15')).toBe(0);
    expect(daysLeft('2026-06-16', '2026-06-15')).toBe(1);
    expect(daysLeft('2026-06-30', '2026-06-15')).toBe(15);
    expect(daysLeft('2026-06-14', '2026-06-15')).toBe(-1);
  });

  it('counts across month boundaries', () => {
    expect(daysLeft('2026-02-01', '2026-01-31')).toBe(1);
    expect(daysLeft('2026-03-01', '2026-02-28')).toBe(1);
    expect(daysLeft('2026-03-01', '2026-01-01')).toBe(59);
  });

  it('counts across year boundaries and leap years', () => {
    expect(daysLeft('2027-01-01', '2026-12-31')).toBe(1);
    expect(daysLeft('2026-12-31', '2027-01-01')).toBe(-1);
    expect(daysLeft('2028-03-01', '2028-02-28')).toBe(2);
    expect(daysLeft('2027-03-01', '2027-02-28')).toBe(1);
    expect(daysLeft('2027-01-01', '2026-01-01')).toBe(365);
    expect(daysLeft('2029-01-01', '2028-01-01')).toBe(366);
  });

  it('is exact across daylight saving changes (Europe/Berlin and America/New_York)', () => {
    // 2026: Berlin springs forward on 29 March (23 h day) and falls back on 25 October (25 h day).
    expect(daysLeft('2026-03-30', '2026-03-28')).toBe(2);
    expect(daysLeft('2026-03-29', '2026-03-28')).toBe(1);
    expect(daysLeft('2026-03-30', '2026-03-29')).toBe(1);
    expect(daysLeft('2026-10-26', '2026-10-24')).toBe(2);
    expect(daysLeft('2026-10-25', '2026-10-24')).toBe(1);
    expect(daysLeft('2026-10-26', '2026-10-25')).toBe(1);
    // US: 8 March and 1 November 2026.
    expect(daysLeft('2026-03-09', '2026-03-07')).toBe(2);
    expect(daysLeft('2026-11-02', '2026-10-31')).toBe(2);
    // A range that spans both changes.
    expect(daysLeft('2026-12-31', '2026-01-01')).toBe(364);
  });

  it('returns an integer for every day of a DST year', () => {
    const start = new Date(2026, 0, 1);
    for (let n = 0; n < 366; n++) {
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + n);
      expect(daysLeft(toIsoDate(day), '2026-01-01'), toIsoDate(day)).toBe(n);
    }
  });
});

describe('isExpired', () => {
  it('keeps the last day inclusive: until = today is not yet expired', () => {
    expect(isExpired(until('2026-06-15'), '2026-06-15')).toBe(false);
    expect(isExpired(until('2026-06-15'), '2026-06-14')).toBe(false);
    expect(isExpired(until('2026-06-15'), '2026-06-16')).toBe(true);
  });

  it('expires on the first day of the next month and year', () => {
    expect(isExpired(until('2026-01-31'), '2026-02-01')).toBe(true);
    expect(isExpired(until('2026-12-31'), '2027-01-01')).toBe(true);
    expect(isExpired(until('2026-12-31'), '2026-12-31')).toBe(false);
  });
});

describe('dueRules', () => {
  const today = '2026-06-15';
  const map: ExpiryMap = {
    a1: {
      Old: until('2026-06-14'),
      OldDelete: until('2026-06-14', 'delete'),
      LastDay: until('2026-06-15'),
      Future: until('2026-07-01'),
      Gone: until('2026-01-01'),
      AlreadyOff: until('2026-01-01'),
      AlreadyOffDelete: until('2026-01-01', 'delete'),
    },
    a2: { Old: until('2026-01-01') },
    unreadable: { Old: until('2026-01-01') },
  };
  const existing = {
    a1: [
      { name: 'Old', enabled: true },
      { name: 'OldDelete', enabled: true },
      { name: 'LastDay', enabled: true },
      { name: 'Future', enabled: true },
      { name: 'AlreadyOff', enabled: false },
      { name: 'AlreadyOffDelete', enabled: false },
    ],
    a2: [{ name: 'Old', enabled: true }],
  };

  it('returns expired rules that still exist, with what should happen to them', () => {
    expect(dueRules(map, existing, today)).toEqual([
      { accountId: 'a1', name: 'Old', then: 'disable' },
      { accountId: 'a1', name: 'OldDelete', then: 'delete' },
      { accountId: 'a1', name: 'AlreadyOffDelete', then: 'delete' },
      { accountId: 'a2', name: 'Old', then: 'disable' },
    ]);
  });

  it('does not touch the last day, future rules, vanished rules, disabled rules or unreadable accounts', () => {
    const names = dueRules(map, existing, today).map((rule) => rule.name);
    for (const name of ['LastDay', 'Future', 'Gone', 'AlreadyOff']) {
      expect(names).not.toContain(name);
    }
    expect(dueRules(map, existing, today).some((rule) => rule.accountId === 'unreadable')).toBe(
      false
    );
  });

  it('returns nothing for an empty map and does not mutate its input', () => {
    expect(dueRules({}, existing, today)).toEqual([]);
    const copy = JSON.parse(JSON.stringify(map));
    dueRules(map, existing, today);
    expect(map).toEqual(copy);
  });

  it('matches rule names exactly', () => {
    expect(
      dueRules({ a: { old: until('2026-01-01') } }, { a: [{ name: 'Old', enabled: true }] }, today)
    ).toEqual([]);
  });
});

describe('pruneExpiry', () => {
  const map: ExpiryMap = {
    a1: { Keep: until('2026-07-01'), Drop: until('2026-07-01') },
    a2: { Drop: until('2026-07-01') },
    a3: { Untouched: until('2026-07-01') },
  };

  it('drops entries of vanished rules and accounts left empty', () => {
    const result = pruneExpiry(map, { a1: [{ name: 'Keep' }], a2: [{ name: 'Other' }] });
    expect(result).toEqual({
      a1: { Keep: until('2026-07-01') },
      a3: { Untouched: until('2026-07-01') },
    });
  });

  it('keeps accounts that could not be read, untouched', () => {
    expect(pruneExpiry(map, {}).a3).toEqual({ Untouched: until('2026-07-01') });
    expect(pruneExpiry(map, {})).toEqual(map);
  });

  it('removes everything of an account that is readable but has no rules', () => {
    expect(pruneExpiry(map, { a1: [], a2: [], a3: [] })).toEqual({});
  });

  it('does not mutate its input', () => {
    const copy = JSON.parse(JSON.stringify(map));
    pruneExpiry(map, { a1: [] });
    expect(map).toEqual(copy);
  });
});

describe('setExpiry', () => {
  it('adds, replaces and removes an entry without mutating', () => {
    const empty: ExpiryMap = {};
    const added = setExpiry(empty, 'a1', 'Rule', until('2026-07-01'));
    expect(added).toEqual({ a1: { Rule: until('2026-07-01') } });
    expect(empty).toEqual({});

    const replaced = setExpiry(added, 'a1', 'Rule', until('2026-08-01', 'delete'));
    expect(replaced.a1?.Rule).toEqual(until('2026-08-01', 'delete'));
    expect(added.a1?.Rule).toEqual(until('2026-07-01'));

    const removed = setExpiry(replaced, 'a1', 'Rule', null);
    expect(removed).toEqual({});
    expect(replaced.a1?.Rule).toBeDefined();
  });

  it('keeps sibling rules and accounts when removing', () => {
    const map: ExpiryMap = {
      a1: { A: until('2026-07-01'), B: until('2026-07-02') },
      a2: { C: until('2026-07-03') },
    };
    expect(setExpiry(map, 'a1', 'A', null)).toEqual({
      a1: { B: until('2026-07-02') },
      a2: { C: until('2026-07-03') },
    });
  });

  it('removing something that is not there changes nothing', () => {
    const map: ExpiryMap = { a1: { A: until('2026-07-01') } };
    expect(setExpiry(map, 'a1', 'Nope', null)).toEqual(map);
    expect(setExpiry(map, 'a9', 'Nope', null)).toEqual(map);
  });
});

describe('renameExpiry', () => {
  const map: ExpiryMap = { a1: { Old: until('2026-07-01', 'delete'), Other: until('2026-07-02') } };

  it('moves the expiry to the new name and keeps its settings', () => {
    expect(renameExpiry(map, 'a1', 'Old', 'New')).toEqual({
      a1: { Other: until('2026-07-02'), New: until('2026-07-01', 'delete') },
    });
    expect(map.a1?.Old).toBeDefined();
  });

  it('does nothing when the name is unchanged or the rule has no expiry', () => {
    expect(renameExpiry(map, 'a1', 'Old', 'Old')).toBe(map);
    expect(renameExpiry(map, 'a1', 'Missing', 'New')).toBe(map);
    expect(renameExpiry(map, 'a2', 'Old', 'New')).toBe(map);
  });

  it('removes the account entry when it was the only rule and keeps other accounts', () => {
    const single: ExpiryMap = { a1: { Old: until('2026-07-01') }, a2: { X: until('2026-07-01') } };
    const result = renameExpiry(single, 'a1', 'Old', 'New');
    expect(result.a1).toEqual({ New: until('2026-07-01') });
    expect(result.a2).toEqual(single.a2);
  });
});
