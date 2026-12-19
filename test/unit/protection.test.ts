import { describe, expect, it } from 'vitest';
import {
  PROTECTION_RULE_NAMES,
  buildProtectionRule,
  findProtectionRule,
  isProtectedAuthor,
  isProtectionRule,
  normalizeEntry,
  protectionIsFirst,
  readProtectionEntries,
} from '../../src/shared/protection';
import { isTermComplete } from '../../src/shared/fields';
import { validateRule, hasErrors } from '../../src/shared/validate';

describe('normalizeEntry', () => {
  it('lower-cases and trims addresses', () => {
    expect(normalizeEntry('  Max.Muster@Example.ORG ')).toBe('max.muster@example.org');
  });

  it('turns a bare domain into @domain', () => {
    expect(normalizeEntry('example.org')).toBe('@example.org');
    expect(normalizeEntry('Mail.Example.ORG')).toBe('@mail.example.org');
  });

  it('keeps an explicit @domain', () => {
    expect(normalizeEntry('@example.org')).toBe('@example.org');
  });

  it('strips mailto:', () => {
    expect(normalizeEntry('mailto:Boss@corp.de')).toBe('boss@corp.de');
    expect(normalizeEntry('MAILTO:corp.de')).toBe('@corp.de');
  });

  it('leaves free text alone and maps blank to empty', () => {
    expect(normalizeEntry('Max Muster')).toBe('max muster');
    expect(normalizeEntry('')).toBe('');
    expect(normalizeEntry('   ')).toBe('');
    expect(normalizeEntry('mailto:')).toBe('');
  });
});

describe('buildProtectionRule', () => {
  it('builds a top-priority "any from" rule that only stops further processing', () => {
    const rule = buildProtectionRule(['boss@corp.de', 'example.org']);
    expect(rule.name).toBe(PROTECTION_RULE_NAMES[0]);
    expect(rule.match).toBe('any');
    expect(rule.enabled).toBe(true);
    expect(rule.actions).toEqual([{ type: 'stop' }]);
    expect(rule.lock).toBeNull();
    expect(rule.triggers).toMatchObject({ manual: true, incoming: 'beforeJunk' });
  });

  it('uses endsWith for domains and contains for addresses', () => {
    const rule = buildProtectionRule(['boss@corp.de', '@example.org']);
    expect(rule.terms).toEqual([
      { field: 'from', op: 'endsWith', value: '@example.org' },
      { field: 'from', op: 'contains', value: 'boss@corp.de' },
    ]);
  });

  it('normalises, de-duplicates, drops blanks and sorts for stable output', () => {
    const a = buildProtectionRule([
      'Z@x.de',
      'a@x.de',
      'example.org',
      '@EXAMPLE.org',
      ' ',
      'a@x.de',
    ]);
    const b = buildProtectionRule(['a@x.de', '@example.org', 'z@x.de']);
    expect(a).toEqual(b);
    expect(a.terms.map((t) => t.value)).toEqual(['@example.org', 'a@x.de', 'z@x.de']);
  });

  it('accepts a custom (legacy) name', () => {
    expect(buildProtectionRule([], PROTECTION_RULE_NAMES[1]).name).toBe(
      'Thunderule: Protected senders'
    );
  });

  it('produces complete terms the editor accepts', () => {
    const rule = buildProtectionRule(['boss@corp.de', 'example.org']);
    expect(rule.terms.every(isTermComplete)).toBe(true);
    expect(hasErrors(validateRule(rule))).toBe(false);
  });
});

describe('readProtectionEntries', () => {
  it('round-trips build -> read in normalised order', () => {
    const entries = ['Z@x.de', 'example.org', 'a@x.de'];
    const rule = buildProtectionRule(entries);
    expect(readProtectionEntries([rule])).toEqual(['@example.org', 'a@x.de', 'z@x.de']);
  });

  it('round-trips an empty list', () => {
    expect(readProtectionEntries([buildProtectionRule([])])).toEqual([]);
  });

  it('finds the rule among others, under either name, and ignores everything else', () => {
    const other = {
      name: 'Other',
      terms: [{ field: 'from' as const, op: 'is' as const, value: 'no@x.de' }],
    };
    const legacy = {
      ...buildProtectionRule(['a@x.de']),
      name: PROTECTION_RULE_NAMES[1]!,
    };
    expect(readProtectionEntries([other, legacy])).toEqual(['a@x.de']);
    expect(readProtectionEntries([other])).toEqual([]);
    expect(readProtectionEntries([])).toEqual([]);
  });

  it('only reads from-terms with text values', () => {
    const rule = {
      name: PROTECTION_RULE_NAMES[0]!,
      terms: [
        { field: 'subject' as const, op: 'contains' as const, value: 'x' },
        { field: 'from' as const, op: 'isEmpty' as const, value: null },
        { field: 'from' as const, op: 'contains' as const, value: 'A@X.de' },
      ],
    };
    expect(readProtectionEntries([rule])).toEqual(['a@x.de']);
  });
});

describe('isProtectedAuthor', () => {
  it('protects an exact address, in bracketed or bare form, in any case', () => {
    expect(isProtectedAuthor('Boss <Boss@Corp.de>', ['boss@corp.de'])).toBe(true);
    expect(isProtectedAuthor('boss@corp.de', ['boss@corp.de'])).toBe(true);
    expect(isProtectedAuthor('  BOSS@CORP.DE  ', ['boss@corp.de'])).toBe(true);
    expect(isProtectedAuthor('other@corp.de', ['boss@corp.de'])).toBe(false);
  });

  it('protects a whole domain', () => {
    expect(isProtectedAuthor('Anna <anna@example.org>', ['@example.org'])).toBe(true);
    expect(isProtectedAuthor('anna@example.org', ['@example.org'])).toBe(true);
  });

  it('does not protect look-alike domains', () => {
    expect(isProtectedAuthor('x@example.org.evil.test', ['@example.org'])).toBe(false);
    expect(isProtectedAuthor('Anna <x@example.org.evil.test>', ['@example.org'])).toBe(false);
    expect(isProtectedAuthor('x@notexample.org', ['@example.org'])).toBe(false);
    expect(isProtectedAuthor('x@evil-example.org', ['@example.org'])).toBe(false);
  });

  it('does not let a display name that mimics a protected domain through', () => {
    expect(isProtectedAuthor('"x@example.org" <attacker@evil.test>', ['@example.org'])).toBe(false);
  });

  it('is never protected by an empty list', () => {
    expect(isProtectedAuthor('a@b.de', [])).toBe(false);
  });

  it('agrees with the rule it builds, for both kinds of entry', () => {
    const rule = buildProtectionRule(['boss@corp.de', 'example.org']);
    const entries = readProtectionEntries([rule]);
    for (const [author, expected] of [
      ['Boss <boss@corp.de>', true],
      ['x@example.org', true],
      ['x@example.org.evil.test', false],
      ['x@corp.de', false],
    ] as const) {
      expect(isProtectedAuthor(author, entries), author).toBe(expected);
    }
  });
});

describe('findProtectionRule and protectionIsFirst', () => {
  it('recognises both rule names', () => {
    for (const name of PROTECTION_RULE_NAMES) {
      expect(isProtectionRule({ name })).toBe(true);
    }
    expect(isProtectionRule({ name: 'thunderule: schutzliste' })).toBe(false);
    expect(findProtectionRule([{ name: 'A' }, { name: PROTECTION_RULE_NAMES[0]! }])?.name).toBe(
      PROTECTION_RULE_NAMES[0]
    );
    expect(findProtectionRule([{ name: 'A' }])).toBeUndefined();
  });

  it('is first when there is no protection rule or it sits at index 0', () => {
    expect(protectionIsFirst([])).toBe(true);
    expect(protectionIsFirst([{ name: 'A', index: 0 }])).toBe(true);
    expect(protectionIsFirst([{ name: PROTECTION_RULE_NAMES[0]!, index: 0 }])).toBe(true);
  });

  it('is not first when other rules run before it', () => {
    expect(
      protectionIsFirst([
        { name: 'A', index: 0 },
        { name: PROTECTION_RULE_NAMES[1]!, index: 1 },
      ])
    ).toBe(false);
  });
});
