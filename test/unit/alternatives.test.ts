import { describe, expect, it } from 'vitest';
import {
  baseName,
  blocksOf,
  mergeParts,
  parsePartName,
  partName,
  rawNames,
  splitIntoParts,
  targetsOf,
} from '../../src/shared/alternatives';
import { describeRule, segmentsToText } from '../../src/shared/describe';
import { emptyRule } from '../../src/shared/model';
import type { Rule, StoredRule, Term } from '../../src/shared/model';
import { validateRule } from '../../src/shared/validate';
import { phrasesDe, phrasesEn } from '../../src/ui/i18n/phrases';

const from = (value: string, startsBlock = false): Term =>
  startsBlock
    ? { field: 'from', op: 'contains', value, startsBlock: true }
    : { field: 'from', op: 'contains', value };
const subject = (value: string, startsBlock = false): Term =>
  startsBlock
    ? { field: 'subject', op: 'contains', value, startsBlock: true }
    : { field: 'subject', op: 'contains', value };

const withAlternatives: Rule = {
  ...emptyRule(),
  name: 'Kunden',
  match: 'blocks',
  terms: [
    from('@a.example'),
    subject('Angebot'),
    from('@b.example', true),
    from('@c.example', true),
  ],
  actions: [{ type: 'star' }],
};

function stored(rules: Rule[]): StoredRule[] {
  return rules.map((rule, index) => ({
    ...rule,
    accountId: 'account1',
    index,
    temporary: false,
    lock: rule.lock ?? null,
  }));
}

describe('part names', () => {
  it('marks parts only when there are several', () => {
    expect(partName('Kunden', 0, 1)).toBe('Kunden');
    expect(partName('Kunden', 0, 3)).toBe('Kunden [1/3]');
    expect(partName('Kunden', 2, 3)).toBe('Kunden [3/3]');
  });

  it('parses its own names and nothing else', () => {
    expect(parsePartName('Kunden [2/3]')).toEqual({ base: 'Kunden', index: 1, count: 3 });
    expect(parsePartName('Kunden')).toBeNull();
    expect(parsePartName('Kunden [1/1]')).toBeNull();
    expect(parsePartName('Kunden [4/3]')).toBeNull();
    expect(parsePartName('Kunden [0/3]')).toBeNull();
    expect(parsePartName('[JIRA] Tickets')).toBeNull();
    expect(baseName('Kunden [2/3]')).toBe('Kunden');
    expect(baseName('[JIRA] Tickets')).toBe('[JIRA] Tickets');
  });
});

describe('splitting a rule into plain filters', () => {
  it('groups conditions into alternatives', () => {
    expect(blocksOf(withAlternatives).map((block) => block.length)).toEqual([2, 1, 1]);
    expect(blocksOf({ match: 'all', terms: [from('a'), from('b')] })).toHaveLength(1);
    expect(blocksOf({ match: 'blocks', terms: [] })).toEqual([]);
  });

  it('writes one "all conditions" filter per alternative with the same actions', () => {
    const parts = splitIntoParts(withAlternatives);
    expect(parts.map((part) => part.name)).toEqual([
      'Kunden [1/3]',
      'Kunden [2/3]',
      'Kunden [3/3]',
    ]);
    expect(parts.every((part) => part.match === 'all')).toBe(true);
    expect(parts.map((part) => part.terms.length)).toEqual([2, 1, 1]);
    expect(parts.every((part) => part.terms.every((term) => !('startsBlock' in term)))).toBe(true);
    expect(parts.every((part) => part.actions === withAlternatives.actions)).toBe(true);
  });

  it('leaves ordinary rules alone and turns a single alternative into an ordinary rule', () => {
    const plain: Rule = {
      ...emptyRule(),
      name: 'x',
      terms: [from('a')],
      actions: [{ type: 'star' }],
    };
    expect(splitIntoParts(plain)).toEqual([plain]);
    const single = splitIntoParts({ ...plain, match: 'blocks' });
    expect(single).toHaveLength(1);
    expect(single[0]).toMatchObject({ name: 'x', match: 'all' });
  });
});

describe('recognising the parts again', () => {
  it('merges the parts of a rule and round-trips it', () => {
    const before: Rule = {
      ...emptyRule(),
      name: 'Davor',
      terms: [from('x')],
      actions: [{ type: 'star' }],
    };
    const merged = mergeParts(stored([before, ...splitIntoParts(withAlternatives)]));
    expect(merged.map((rule) => rule.name)).toEqual(['Davor', 'Kunden']);
    const rule = merged[1]!;
    expect(rule.index).toBe(1);
    expect(rule.match).toBe('blocks');
    expect(rule.terms).toEqual(withAlternatives.terms);
    expect(targetsOf(rule)).toEqual([
      { index: 1, name: 'Kunden [1/3]' },
      { index: 2, name: 'Kunden [2/3]' },
      { index: 3, name: 'Kunden [3/3]' },
    ]);
    expect(rawNames(merged)).toEqual(['Davor', 'Kunden [1/3]', 'Kunden [2/3]', 'Kunden [3/3]']);
    // Splitting what was merged gives the stored filters back.
    expect(splitIntoParts(rule).map((part) => [part.name, part.terms])).toEqual(
      splitIntoParts(withAlternatives).map((part) => [part.name, part.terms])
    );
  });

  it('is on only when every alternative is on', () => {
    const parts = stored(splitIntoParts(withAlternatives));
    parts[1]!.enabled = false;
    expect(mergeParts(parts)[0]!.enabled).toBe(false);
  });

  it('keeps filters separate when anything contradicts a merge', () => {
    const parts = (): StoredRule[] => stored(splitIntoParts(withAlternatives));
    const names = (rules: StoredRule[]): string[] => mergeParts(rules).map((rule) => rule.name);
    const all = ['Kunden [1/3]', 'Kunden [2/3]', 'Kunden [3/3]'];

    const incomplete = parts().slice(0, 2);
    expect(names(incomplete)).toEqual(all.slice(0, 2));

    const reordered = parts();
    reordered.reverse();
    reordered.forEach((rule, index) => (rule.index = index));
    expect(names(reordered)).toEqual([...all].reverse());

    const otherAction = parts();
    otherAction[2] = { ...otherAction[2]!, actions: [{ type: 'markRead' }] };
    expect(names(otherAction)).toEqual(all);

    const otherTrigger = parts();
    otherTrigger[1] = {
      ...otherTrigger[1]!,
      triggers: { ...otherTrigger[1]!.triggers, manual: false },
    };
    expect(names(otherTrigger)).toEqual(all);

    const anyMode = parts();
    anyMode[0] = { ...anyMode[0]!, match: 'any' };
    expect(names(anyMode)).toEqual(all);

    const interrupted = parts();
    interrupted.splice(1, 0, { ...interrupted[0]!, name: 'Dazwischen' });
    interrupted.forEach((rule, index) => (rule.index = index));
    expect(names(interrupted)).toEqual([
      'Kunden [1/3]',
      'Dazwischen',
      'Kunden [2/3]',
      'Kunden [3/3]',
    ]);
  });

  it('gives every rule its parts and merged positions', () => {
    const merged = mergeParts(
      stored([
        ...splitIntoParts(withAlternatives),
        { ...emptyRule(), name: 'Danach', terms: [from('y')], actions: [{ type: 'star' }] },
      ])
    );
    expect(merged.map((rule) => rule.index)).toEqual([0, 1]);
    expect(targetsOf(merged[1]!)).toEqual([{ index: 3, name: 'Danach' }]);
  });
});

describe('alternatives in sentences and validation', () => {
  it('reads as alternatives, with brackets around blocks of several conditions', () => {
    expect(segmentsToText(describeRule(withAlternatives, phrasesDe))).toBe(
      'Wenn (der Absender @a.example enthält und der Betreff Angebot enthält) oder der Absender @b.example enthält oder der Absender @c.example enthält, dann mit Stern markieren.'
    );
    expect(segmentsToText(describeRule(withAlternatives, phrasesEn))).toBe(
      'If (the sender contains @a.example and the subject contains Angebot) or the sender contains @b.example or the sender contains @c.example, then add a star.'
    );
  });

  it('warns when a message could be forwarded twice', () => {
    const forwarding: Rule = {
      ...withAlternatives,
      actions: [{ type: 'forward', value: 'a@b.example' }],
    };
    expect(validateRule(forwarding).map((issue) => issue.code)).toContain('alternativesSendTwice');
    const stopping: Rule = { ...forwarding, actions: [...forwarding.actions, { type: 'stop' }] };
    expect(validateRule(stopping).map((issue) => issue.code)).not.toContain(
      'alternativesSendTwice'
    );
    expect(validateRule(withAlternatives)).toEqual([]);
  });
});
