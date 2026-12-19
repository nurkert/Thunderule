import { describe, expect, it } from 'vitest';
import { hasErrors, suggestName, uniqueName, validateRule } from '../../src/shared/validate';
import type { Issue, IssueCode } from '../../src/shared/validate';
import { emptyRule } from '../../src/shared/model';
import type { Action, FieldOperators, Rule, Term } from '../../src/shared/model';
import { phrasesDe, phrasesEn } from '../../src/ui/i18n/phrases';

const folder = { accountId: 'a1', path: 'INBOX/News', name: 'Newsletter' };

function rule(partial: Partial<Rule> = {}): Rule {
  return {
    ...emptyRule(),
    name: 'News',
    terms: [{ field: 'from', op: 'contains', value: '@heise.de' }],
    actions: [{ type: 'move', folder }],
    ...partial,
  };
}

const codes = (issues: Issue[]): IssueCode[] => issues.map((issue) => issue.code);

describe('validateRule', () => {
  it('accepts a complete rule', () => {
    expect(validateRule(rule())).toEqual([]);
  });

  it('noTerms: match all/any needs conditions, match everything does not', () => {
    expect(codes(validateRule(rule({ terms: [] })))).toEqual(['noTerms']);
    expect(codes(validateRule(rule({ terms: [], match: 'any' })))).toEqual(['noTerms']);
    expect(validateRule(rule({ terms: [], match: 'everything' }))).toEqual([]);
  });

  it('does not check conditions of a rule that matches everything', () => {
    const terms: Term[] = [{ field: 'from', op: 'contains', value: '' }];
    expect(validateRule(rule({ match: 'everything', terms }))).toEqual([]);
  });

  it('termIncomplete: reports the index of each incomplete condition', () => {
    const terms: Term[] = [
      { field: 'from', op: 'contains', value: 'ok' },
      { field: 'subject', op: 'contains', value: '' },
      { field: 'size', op: 'greaterThan', value: null },
    ];
    expect(validateRule(rule({ terms }))).toEqual([
      { code: 'termIncomplete', severity: 'error', part: { kind: 'term', index: 1 } },
      { code: 'termIncomplete', severity: 'error', part: { kind: 'term', index: 2 } },
    ]);
  });

  it('termIncomplete: header term without header name', () => {
    const terms: Term[] = [{ field: 'header', op: 'contains', value: 'x' }];
    expect(codes(validateRule(rule({ terms })))).toEqual(['termIncomplete']);
  });

  it('invalidHeader: names with spaces, colons or non-ASCII are rejected', () => {
    for (const header of ['List Id', 'List-Id:', 'Lïst-Id', 'X\tY']) {
      const terms: Term[] = [{ field: 'header', header, op: 'contains', value: 'x' }];
      expect(validateRule(rule({ terms })), header).toEqual([
        { code: 'invalidHeader', severity: 'error', part: { kind: 'term', index: 0 } },
      ]);
    }
    for (const header of ['List-Id', 'X-Spam-Status', 'Message_ID', ' List-Id ']) {
      const terms: Term[] = [{ field: 'header', header, op: 'contains', value: 'x' }];
      expect(validateRule(rule({ terms })), header).toEqual([]);
    }
  });

  it('operatorUnavailable: only when operators are supplied', () => {
    const operators: FieldOperators = { from: ['is'], subject: ['contains'] };
    const terms: Term[] = [
      { field: 'from', op: 'contains', value: 'x' },
      { field: 'subject', op: 'contains', value: 'y' },
      { field: 'body', op: 'contains', value: 'z' },
    ];
    expect(validateRule(rule({ terms }), { operators })).toEqual([
      { code: 'operatorUnavailable', severity: 'error', part: { kind: 'term', index: 0 } },
      { code: 'operatorUnavailable', severity: 'error', part: { kind: 'term', index: 2 } },
    ]);
    expect(validateRule(rule({ terms }))).toEqual([]);
  });

  it('operatorUnavailable: custom terms are exempt, incomplete terms report only once', () => {
    const operators: FieldOperators = {};
    const custom: Term[] = [{ field: 'custom', customId: 'x', op: 'is', value: 'y' }];
    expect(validateRule(rule({ terms: custom }), { operators })).toEqual([]);
    const incomplete: Term[] = [{ field: 'from', op: 'contains', value: '' }];
    expect(codes(validateRule(rule({ terms: incomplete }), { operators }))).toEqual([
      'termIncomplete',
    ]);
  });

  it('noActions', () => {
    expect(codes(validateRule(rule({ actions: [] })))).toEqual(['noActions']);
  });

  it('folderMissing: a folder that vanished', () => {
    const actions: Action[] = [{ type: 'move', folder: { ...folder, missing: true } }];
    expect(validateRule(rule({ actions }))).toEqual([
      { code: 'folderMissing', severity: 'error', part: { kind: 'action', index: 0 } },
    ]);
  });

  it('actionIncomplete: no folder, no tag, junk score of 50', () => {
    const actions: Action[] = [
      { type: 'move' },
      { type: 'tag', value: '' },
      { type: 'junkScore', value: 50 },
      { type: 'markRead' },
    ];
    expect(validateRule(rule({ actions }))).toEqual([
      { code: 'actionIncomplete', severity: 'error', part: { kind: 'action', index: 0 } },
      { code: 'actionIncomplete', severity: 'error', part: { kind: 'action', index: 1 } },
      { code: 'actionIncomplete', severity: 'error', part: { kind: 'action', index: 2 } },
    ]);
  });

  it('invalidAddress: a typed but malformed forward address; an empty one is just incomplete', () => {
    const bad = validateRule(rule({ actions: [{ type: 'forward', value: 'not-an-address' }] }));
    expect(bad).toEqual([
      { code: 'invalidAddress', severity: 'error', part: { kind: 'action', index: 0 } },
    ]);
    expect(codes(validateRule(rule({ actions: [{ type: 'forward', value: '' }] })))).toEqual([
      'actionIncomplete',
    ]);
    expect(validateRule(rule({ actions: [{ type: 'forward', value: 'a@b.de' }] }))).toEqual([]);
  });

  it('moveAndDelete: a warning without part, not an error', () => {
    const actions: Action[] = [{ type: 'move', folder }, { type: 'delete' }];
    const issues = validateRule(rule({ actions }));
    expect(issues).toEqual([{ code: 'moveAndDelete', severity: 'warning' }]);
    expect(hasErrors(issues)).toBe(false);
  });

  it('duplicateName: compares the trimmed name against the other rules', () => {
    expect(codes(validateRule(rule({ name: '  News ' }), { otherNames: ['News', 'x'] }))).toEqual([
      'duplicateName',
    ]);
    expect(validateRule(rule({ name: 'News' }), { otherNames: ['Other'] })).toEqual([]);
    expect(validateRule(rule({ name: '' }), { otherNames: [''] })).toEqual([]);
  });

  it('collects several issues at once, conditions before actions', () => {
    const issues = validateRule(rule({ terms: [], actions: [], name: 'Dup' }), {
      otherNames: ['Dup'],
    });
    expect(codes(issues)).toEqual(['noTerms', 'noActions', 'duplicateName']);
    expect(hasErrors(issues)).toBe(true);
  });

  describe('locked rules', () => {
    const broken = {
      terms: [{ field: 'from', op: 'contains', value: '' }] as Term[],
      actions: [{ type: 'move' }] as Action[],
    };

    it('does not validate read-only conditions', () => {
      for (const lock of ['unparseable', 'grouping', 'mixedBoolean', 'unknownTerm'] as const) {
        const issues = validateRule(
          rule({ lock, terms: broken.terms, actions: [{ type: 'markRead' }] })
        );
        expect(codes(issues), lock).not.toContain('termIncomplete');
        expect(codes(issues), lock).not.toContain('noTerms');
      }
    });

    it('does not validate actions of rules with unparseable or unknown actions', () => {
      for (const lock of ['unparseable', 'unknownAction'] as const) {
        const issues = validateRule(rule({ lock, actions: broken.actions, terms: [] }));
        expect(codes(issues), lock).not.toContain('actionIncomplete');
        expect(codes(issues), lock).not.toContain('noActions');
      }
    });

    it('still validates conditions when only an action is unknown', () => {
      const issues = validateRule(rule({ lock: 'unknownAction', terms: broken.terms }));
      expect(codes(issues)).toEqual(['termIncomplete']);
    });

    it('still validates actions when only a condition is locked', () => {
      const issues = validateRule(rule({ lock: 'grouping', actions: broken.actions }));
      expect(codes(issues)).toEqual(['actionIncomplete']);
    });

    it('a fully locked rule only reports a duplicate name', () => {
      expect(
        codes(
          validateRule(rule({ lock: 'unparseable', terms: [], actions: [], name: 'A' }), {
            otherNames: ['A'],
          })
        )
      ).toEqual(['duplicateName']);
    });
  });
});

describe('hasErrors', () => {
  it('is true only when an error is present', () => {
    expect(hasErrors([])).toBe(false);
    expect(hasErrors([{ code: 'moveAndDelete', severity: 'warning' }])).toBe(false);
    expect(
      hasErrors([
        { code: 'moveAndDelete', severity: 'warning' },
        { code: 'noTerms', severity: 'error' },
      ])
    ).toBe(true);
  });
});

describe('uniqueName', () => {
  it('returns the base when it is free', () => {
    expect(uniqueName('News', [])).toBe('News');
    expect(uniqueName('News', ['Other'])).toBe('News');
  });

  it('appends the next free number', () => {
    expect(uniqueName('News', ['News'])).toBe('News 2');
    expect(uniqueName('News', ['News', 'News 2', 'News 3'])).toBe('News 4');
    expect(uniqueName('News', ['News', 'News 3'])).toBe('News 2');
  });

  it('accepts any iterable and is case-sensitive', () => {
    expect(uniqueName('News', new Set(['News']))).toBe('News 2');
    expect(uniqueName('News', ['news'])).toBe('News');
  });

  it('does not exhaust a one-shot iterator', () => {
    function* names() {
      yield 'News';
      yield 'News 2';
    }
    expect(uniqueName('News', names())).toBe('News 3');
  });
});

describe('suggestName', () => {
  it('uses the first text value and the target folder', () => {
    expect(suggestName(rule(), phrasesDe)).toBe('@heise.de → Newsletter');
  });

  it('skips conditions without a text value', () => {
    const terms: Term[] = [
      { field: 'hasAttachment', op: 'is', value: null },
      { field: 'size', op: 'greaterThan', value: 10 },
      { field: 'subject', op: 'contains', value: '[Alert]' },
    ];
    expect(suggestName(rule({ terms }), phrasesEn)).toBe('[Alert] → Newsletter');
  });

  it('names "match everything" rules by the localised frame', () => {
    expect(suggestName(rule({ match: 'everything', terms: [] }), phrasesDe)).toBe(
      'Bei jeder Nachricht → Newsletter'
    );
    expect(suggestName(rule({ match: 'everything', terms: [] }), phrasesEn)).toBe(
      'For every message → Newsletter'
    );
  });

  it('falls back to the sentence when there is no target folder name', () => {
    const actions: Action[] = [{ type: 'markRead' }];
    expect(suggestName(rule({ actions }), phrasesEn)).toBe(
      'If the sender contains @heise.de, then mark as read'
    );
  });

  it('summarises with a single condition in the fallback sentence', () => {
    const terms: Term[] = [
      { field: 'from', op: 'contains', value: 'a' },
      { field: 'from', op: 'contains', value: 'b' },
    ];
    const name = suggestName(rule({ terms, actions: [{ type: 'star' }] }), phrasesEn);
    expect(name.startsWith('If the sender contains a and 1 more condition, then add a')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(60);
  });

  it('never exceeds 60 characters and ends with an ellipsis when shortened', () => {
    const long = 'x'.repeat(100);
    const terms: Term[] = [{ field: 'subject', op: 'contains', value: long }];
    const name = suggestName(rule({ terms }), phrasesEn);
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith('…')).toBe(true);
    const sentence = suggestName(rule({ terms, actions: [{ type: 'star' }] }), phrasesEn);
    expect(sentence.length).toBeLessThanOrEqual(60);
    expect(sentence.endsWith('…')).toBe(true);
  });

  it('does not end with a full stop or placeholder', () => {
    const name = suggestName(rule({ terms: [], actions: [] }), phrasesDe);
    expect(name).not.toMatch(/\.$/);
    expect(name).not.toMatch(/\{/);
    expect(name.length).toBeGreaterThan(0);
  });

  it('uses the folder name even when the folder is not on the first action', () => {
    const actions: Action[] = [
      { type: 'markRead' },
      { type: 'copy', folder: { ...folder, name: 'Backup' } },
    ];
    expect(suggestName(rule({ actions }), phrasesEn)).toBe('@heise.de → Backup');
  });

  it('falls back to the folder path when the folder has no display name', () => {
    const actions: Action[] = [{ type: 'move', folder: { accountId: 'a1', path: 'INBOX/News' } }];
    expect(suggestName(rule({ actions }), phrasesEn)).toBe('@heise.de → INBOX/News');
  });
});
