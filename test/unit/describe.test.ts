import { describe, expect, it } from 'vitest';
import {
  describeAction,
  describeRule,
  describeTerm,
  segmentsToText,
} from '../../src/shared/describe';
import type { DescribeContext, Phrases, Segment } from '../../src/shared/describe';
import { TEXT_FIELDS, valueKind } from '../../src/shared/fields';
import { ACTION_TYPES, FIELDS, OPERATORS } from '../../src/shared/model';
import type { Action, FieldId, OperatorId, Rule, Term } from '../../src/shared/model';
import { phrasesDe, phrasesEn } from '../../src/ui/i18n/phrases';

const folder = (name: string, path = `INBOX/${name}`): Action['folder'] => ({
  accountId: 'a1',
  path,
  name,
});

function rule(partial: Partial<Rule>): Rule {
  return {
    name: 'r',
    enabled: true,
    match: 'all',
    terms: [],
    actions: [],
    triggers: {
      manual: true,
      incoming: 'beforeJunk',
      archive: false,
      afterSend: false,
      periodic: false,
    },
    lock: null,
    ...partial,
  };
}

const text = (
  r: Pick<Rule, 'match' | 'terms' | 'actions' | 'lock'>,
  p: Phrases,
  c?: DescribeContext
) => segmentsToText(describeRule(r, p, c));

const newsletterTerms: Term[] = [
  { field: 'from', op: 'contains', value: '@heise.de' },
  { field: 'subject', op: 'beginsWith', value: '[News]' },
];
const newsletterActions: Action[] = [
  { type: 'move', folder: folder('Newsletter') },
  { type: 'markRead' },
];

describe('describeRule: German', () => {
  it('writes a subordinate clause with the verb last', () => {
    expect(text(rule({ terms: newsletterTerms, actions: newsletterActions }), phrasesDe)).toBe(
      'Wenn der Absender @heise.de enthält und der Betreff mit [News] beginnt, dann nach Newsletter verschieben und als gelesen markieren.'
    );
  });

  it('joins three conditions with commas and a final "und"', () => {
    const terms: Term[] = [
      { field: 'from', op: 'is', value: 'a@b.de' },
      { field: 'subject', op: 'contains', value: 'Rechnung' },
      { field: 'to', op: 'notContains', value: 'c@d.de' },
    ];
    expect(text(rule({ terms, actions: [{ type: 'markRead' }] }), phrasesDe)).toBe(
      'Wenn der Absender a@b.de ist, der Betreff Rechnung enthält und das An-Feld c@d.de nicht enthält, dann als gelesen markieren.'
    );
  });

  it('uses "oder" for match any', () => {
    const terms: Term[] = [
      { field: 'subject', op: 'contains', value: 'PROBLEM' },
      { field: 'subject', op: 'contains', value: 'ALERT' },
      { field: 'subject', op: 'contains', value: 'FAIL' },
    ];
    const out = text(rule({ match: 'any', terms, actions: [{ type: 'star' }] }), phrasesDe);
    expect(out).toBe(
      'Wenn der Betreff PROBLEM enthält oder der Betreff ALERT enthält oder der Betreff FAIL enthält, dann mit Stern markieren.'
    );
    expect(out).not.toContain(' und ');
  });

  it('uses the frame "Bei jeder Nachricht:" for match everything and ignores conditions', () => {
    const out = text(
      rule({
        match: 'everything',
        terms: newsletterTerms,
        actions: [{ type: 'markRead' }],
      }),
      phrasesDe
    );
    expect(out).toBe('Bei jeder Nachricht: als gelesen markieren.');
  });

  it('reads the stop action last, introduced by "danach"', () => {
    const actions: Action[] = [
      { type: 'stop' },
      { type: 'move', folder: folder('Newsletter') },
      { type: 'markRead' },
    ];
    expect(text(rule({ terms: newsletterTerms, actions }), phrasesDe)).toBe(
      'Wenn der Absender @heise.de enthält und der Betreff mit [News] beginnt, dann nach Newsletter verschieben und als gelesen markieren, danach keine weiteren Regeln mehr anwenden.'
    );
  });

  it('describes a lone stop without "danach"', () => {
    const out = text(
      rule({ terms: [newsletterTerms[0]!], actions: [{ type: 'stop' }] }),
      phrasesDe
    );
    expect(out).toBe(
      'Wenn der Absender @heise.de enthält, dann keine weiteren Regeln mehr anwenden.'
    );
  });

  it('puts delete in a danger segment', () => {
    const segments = describeRule(
      rule({ terms: [newsletterTerms[0]!], actions: [{ type: 'delete' }] }),
      phrasesDe
    );
    expect(segments.filter((s) => s.kind === 'danger')).toEqual([
      { kind: 'danger', text: 'löschen' },
    ]);
  });

  it('shows missing values and missing parts as missing segments', () => {
    const segments = describeRule(
      rule({
        terms: [{ field: 'from', op: 'contains', value: '' }],
        actions: [{ type: 'move' }],
      }),
      phrasesDe
    );
    expect(segments.filter((s) => s.kind === 'missing')).toEqual([
      { kind: 'missing', text: '…' },
      { kind: 'missing', text: '(Ordner wählen)' },
    ]);
    expect(segmentsToText(segments)).toBe(
      'Wenn der Absender … enthält, dann nach (Ordner wählen) verschieben.'
    );

    expect(
      describeRule(rule({ terms: [], actions: [] }), phrasesDe)
        .filter((s) => s.kind === 'missing')
        .map((s) => s.text)
    ).toEqual(['noch keine Bedingung gewählt ist', 'noch keine Aktion gewählt']);
    expect(text(rule({ terms: [], actions: [{ type: 'markRead' }] }), phrasesDe)).toBe(
      'Wenn noch keine Bedingung gewählt ist, dann als gelesen markieren.'
    );
  });

  it('summarises conditions beyond maxTerms', () => {
    const terms: Term[] = [
      { field: 'from', op: 'contains', value: 'a' },
      { field: 'from', op: 'contains', value: 'b' },
      { field: 'from', op: 'contains', value: 'c' },
      { field: 'from', op: 'contains', value: 'd' },
    ];
    const actions: Action[] = [{ type: 'markRead' }];
    expect(text(rule({ terms, actions }), phrasesDe, { maxTerms: 1 })).toBe(
      'Wenn der Absender a enthält und 3 weitere Bedingungen, dann als gelesen markieren.'
    );
    expect(
      text(rule({ terms: terms.slice(0, 2), actions }), phrasesDe, {
        maxTerms: 1,
      })
    ).toBe('Wenn der Absender a enthält und 1 weitere Bedingung, dann als gelesen markieren.');
    expect(
      text(rule({ terms: terms.slice(0, 2), actions }), phrasesDe, {
        maxTerms: 2,
      })
    ).not.toContain('weitere');
  });

  it('does not use the "und" summary when the rule matches any condition', () => {
    const terms: Term[] = ['a', 'b', 'c'].map((value) => ({
      field: 'from',
      op: 'contains',
      value,
    }));
    expect(
      text(rule({ match: 'any', terms, actions: [{ type: 'markRead' }] }), phrasesDe, {
        maxTerms: 1,
      })
    ).toContain('2 weitere Bedingungen');
  });

  it('keeps the "oder" meaning when summarising the rest of an any-rule', () => {
    const terms: Term[] = ['a', 'b', 'c'].map((value) => ({
      field: 'from',
      op: 'contains',
      value,
    }));
    const out = text(rule({ match: 'any', terms, actions: [{ type: 'markRead' }] }), phrasesDe, {
      maxTerms: 1,
    });
    expect(out).not.toContain('und 2 weitere');
  });

  it('describes locked rules by their locked wording', () => {
    for (const lock of ['unparseable', 'grouping', 'mixedBoolean'] as const) {
      expect(
        text(
          rule({
            lock,
            terms: newsletterTerms,
            actions: [{ type: 'markRead' }],
          }),
          phrasesDe
        )
      ).toBe(
        'Wenn Bedingungen zutreffen, die sich nur in Thunderbird ansehen lassen, dann als gelesen markieren.'
      );
    }
  });

  it('still describes terms of rules locked only for an unknown action or term', () => {
    const out = text(
      rule({
        lock: 'unknownAction',
        terms: [newsletterTerms[0]!],
        actions: [{ type: 'unknown' }],
      }),
      phrasesDe
    );
    expect(out).toBe(
      'Wenn der Absender @heise.de enthält, dann eine Aktion ausführen, die Thunderule nicht kennt.'
    );
    const unknownTerm = text(
      rule({
        lock: 'unknownTerm',
        terms: [{ field: 'unknown', op: 'unknown', value: null }],
        actions: [{ type: 'markRead' }],
      }),
      phrasesDe
    );
    expect(unknownTerm).toBe(
      'Wenn eine Bedingung zutrifft, die Thunderule nicht darstellen kann, dann als gelesen markieren.'
    );
  });

  it('describes custom header terms', () => {
    const terms: Term[] = [
      {
        field: 'header',
        header: 'List-Id',
        op: 'contains',
        value: 'jira.corp.de',
      },
    ];
    expect(text(rule({ terms, actions: [{ type: 'markRead' }] }), phrasesDe)).toBe(
      'Wenn der Header List-Id jira.corp.de enthält, dann als gelesen markieren.'
    );
    const segments = describeTerm(terms[0]!, phrasesDe);
    expect(segments.find((s) => s.text === 'List-Id')?.kind).toBe('value');
    expect(segments.find((s) => s.text === 'jira.corp.de')?.kind).toBe('value');
  });

  it('flags a header term without header name', () => {
    const segments = describeTerm({ field: 'header', op: 'contains', value: 'x' }, phrasesDe);
    expect(segments.some((s) => s.kind === 'missing')).toBe(true);
  });
});

describe('describeRule: English', () => {
  it('writes the same sentence in English', () => {
    expect(text(rule({ terms: newsletterTerms, actions: newsletterActions }), phrasesEn)).toBe(
      'If the sender contains @heise.de and the subject starts with [News], then move to Newsletter and mark as read.'
    );
  });

  it('handles any, everything and stop', () => {
    const terms: Term[] = [
      { field: 'subject', op: 'contains', value: 'PROBLEM' },
      { field: 'subject', op: 'contains', value: 'ALERT' },
    ];
    expect(text(rule({ match: 'any', terms, actions: [{ type: 'stop' }] }), phrasesEn)).toBe(
      'If the subject contains PROBLEM or the subject contains ALERT, then stop applying further rules.'
    );
    expect(
      text(
        rule({
          match: 'everything',
          actions: [{ type: 'markRead' }, { type: 'stop' }],
        }),
        phrasesEn
      )
    ).toBe('For every message: mark as read, then stop applying further rules.');
  });

  it('has missing wording', () => {
    expect(text(rule({}), phrasesEn)).toBe(
      'If no condition is chosen yet, then no action chosen yet.'
    );
  });

  it('summarises with singular and plural', () => {
    const terms: Term[] = ['a', 'b', 'c'].map((value) => ({
      field: 'from',
      op: 'contains',
      value,
    }));
    expect(
      text(rule({ terms, actions: [{ type: 'star' }] }), phrasesEn, {
        maxTerms: 1,
      })
    ).toBe('If the sender contains a and 2 more conditions, then add a star.');
    expect(
      text(rule({ terms: terms.slice(0, 2), actions: [{ type: 'star' }] }), phrasesEn, {
        maxTerms: 1,
      })
    ).toBe('If the sender contains a and 1 more condition, then add a star.');
  });

  it('keeps the "or" meaning when summarising the rest of an any-rule', () => {
    const terms: Term[] = ['a', 'b', 'c'].map((value) => ({
      field: 'from',
      op: 'contains',
      value,
    }));
    const out = text(rule({ match: 'any', terms, actions: [{ type: 'star' }] }), phrasesEn, {
      maxTerms: 1,
    });
    expect(out).not.toContain('and 2 more');
  });
});

describe('describeTerm', () => {
  it('formats sizes, dates, priorities, states and junk', () => {
    const t = (field: FieldId, op: OperatorId, value: Term['value']): Term => ({
      field,
      op,
      value,
    });
    expect(segmentsToText(describeTerm(t('size', 'greaterThan', 512), phrasesEn))).toBe(
      'the message is larger than 512 KB'
    );
    expect(segmentsToText(describeTerm(t('size', 'greaterThan', 1024), phrasesEn))).toBe(
      'the message is larger than 1 MB'
    );
    expect(segmentsToText(describeTerm(t('size', 'lessThan', 1536), phrasesEn))).toBe(
      'the message is smaller than 1.5 MB'
    );
    expect(segmentsToText(describeTerm(t('size', 'lessThan', 1536), phrasesDe))).toBe(
      'die Nachricht kleiner als 1,5 MB ist'
    );
    expect(segmentsToText(describeTerm(t('date', 'before', '2026-12-05'), phrasesDe))).toBe(
      'das Datum vor dem 05.12.2026 liegt'
    );
    expect(segmentsToText(describeTerm(t('date', 'after', '2026-12-05'), phrasesEn))).toMatch(
      /^the date is after .*2026/
    );
    expect(segmentsToText(describeTerm(t('priority', 'higherThan', 'normal'), phrasesEn))).toBe(
      'the priority is higher than Normal'
    );
    expect(segmentsToText(describeTerm(t('status', 'is', 'starred'), phrasesDe))).toBe(
      'die Nachricht mit Stern markiert ist'
    );
    expect(segmentsToText(describeTerm(t('junkStatus', 'isNot', 'junk'), phrasesDe))).toBe(
      'die Nachricht nicht als Junk eingestuft ist'
    );
    expect(segmentsToText(describeTerm(t('junkStatus', 'is', 'notJunk'), phrasesEn))).toBe(
      'the message is classified as not junk'
    );
    expect(segmentsToText(describeTerm(t('junkPercent', 'greaterThan', 80), phrasesEn))).toBe(
      'the junk probability is above 80 %'
    );
    expect(segmentsToText(describeTerm(t('hasAttachment', 'is', null), phrasesDe))).toBe(
      'die Nachricht einen Anhang hat'
    );
    expect(segmentsToText(describeTerm(t('ageInDays', 'greaterThan', 90), phrasesDe))).toBe(
      'die Nachricht älter als 90 Tage ist'
    );
  });

  it('formats operators without values', () => {
    expect(
      segmentsToText(describeTerm({ field: 'subject', op: 'isEmpty', value: null }, phrasesDe))
    ).toBe('der Betreff leer ist');
    expect(
      segmentsToText(describeTerm({ field: 'tag', op: 'isEmpty', value: null }, phrasesEn))
    ).toBe('the message has no tag');
  });

  it('resolves tag keys and address books through the context', () => {
    const context: DescribeContext = {
      tagName: (key) => (key === '$label1' ? 'Wichtig' : key),
      addressBookName: () => 'Privat',
    };
    expect(
      segmentsToText(
        describeTerm({ field: 'tag', op: 'contains', value: '$label1' }, phrasesDe, context)
      )
    ).toBe('die Nachricht das Schlagwort Wichtig hat');
    expect(
      segmentsToText(describeTerm({ field: 'tag', op: 'contains', value: '$label1' }, phrasesDe))
    ).toBe('die Nachricht das Schlagwort $label1 hat');
    expect(
      segmentsToText(
        describeTerm(
          {
            field: 'from',
            op: 'inAddressBook',
            value: 'moz-abdirectory://abook.sqlite',
          },
          phrasesDe,
          context
        )
      )
    ).toBe('der Absender im Adressbuch Privat steht');
  });

  it('marks values as value segments and wording as text segments', () => {
    const segments = describeTerm({ field: 'from', op: 'contains', value: 'x@y.de' }, phrasesEn);
    expect(segments).toEqual([
      { kind: 'text', text: 'the sender' },
      { kind: 'text', text: ' contains ' },
      { kind: 'value', text: 'x@y.de' },
    ]);
  });

  it('falls back to the unknown wording for terms it cannot show', () => {
    expect(
      segmentsToText(
        describeTerm({ field: 'custom', customId: 'x', op: 'is', value: 'y' }, phrasesEn)
      )
    ).toBe(phrasesEn.unknownTerm);
    expect(
      segmentsToText(describeTerm({ field: 'unknown', op: 'contains', value: 'y' }, phrasesEn))
    ).toBe(phrasesEn.unknownTerm);
    // A date has no "contains" wording.
    expect(
      segmentsToText(
        describeTerm({ field: 'date', op: 'contains', value: '2026-01-01' }, phrasesEn)
      )
    ).toBe(phrasesEn.unknownTerm);
  });

  it('uses the singular for one day', () => {
    const term: Term = { field: 'ageInDays', op: 'greaterThan', value: 1 };
    expect(segmentsToText(describeTerm(term, phrasesEn))).toBe('the message is older than 1 day');
    expect(segmentsToText(describeTerm(term, phrasesDe))).toBe('die Nachricht älter als 1 Tag ist');
  });
});

describe('describeAction', () => {
  it('describes the folder, falling back from name to path', () => {
    expect(
      segmentsToText(describeAction({ type: 'move', folder: folder('Archiv') }, phrasesDe))
    ).toBe('nach Archiv verschieben');
    expect(
      segmentsToText(
        describeAction({ type: 'copy', folder: { accountId: 'a', path: 'INBOX/Sub' } }, phrasesEn)
      )
    ).toBe('copy to INBOX/Sub');
  });

  it('marks destinations as dest segments', () => {
    const segments = describeAction({ type: 'move', folder: folder('Archiv') }, phrasesEn);
    expect(segments.find((s) => s.kind === 'dest')?.text).toBe('Archiv');
    expect(segments.find((s) => s.kind === 'verb')?.text).toBe('move to ');
  });

  it('flags only dangerous actions as danger, with the destination kept as dest', () => {
    const forward = describeAction({ type: 'forward', value: 'boss@corp.de' }, phrasesEn);
    expect(forward).toEqual([
      { kind: 'danger', text: 'forward to ' },
      { kind: 'dest', text: 'boss@corp.de' },
    ]);
    for (const type of ACTION_TYPES) {
      const kinds = new Set(describeAction(sampleAction(type), phrasesEn).map((s) => s.kind));
      // Deleting loses mail; forwarding and replying send mail out.
      const dangerous = ['delete', 'forward', 'reply', 'deleteFromPop'].includes(type);
      expect(kinds.has('danger'), type).toBe(dangerous);
    }
  });

  it('describes tags and priorities', () => {
    const context: DescribeContext = { tagName: () => 'Wichtig' };
    expect(
      segmentsToText(describeAction({ type: 'tag', value: '$label1' }, phrasesDe, context))
    ).toBe('mit dem Schlagwort Wichtig versehen');
    expect(segmentsToText(describeAction({ type: 'priority', value: 'highest' }, phrasesDe))).toBe(
      'die Priorität auf Höchste setzen'
    );
  });

  it('turns junk scores into junk wording', () => {
    expect(segmentsToText(describeAction({ type: 'junkScore', value: 100 }, phrasesEn))).toBe(
      'mark as junk'
    );
    expect(segmentsToText(describeAction({ type: 'junkScore', value: 0 }, phrasesEn))).toBe(
      'mark as not junk'
    );
    expect(segmentsToText(describeAction({ type: 'junkScore', value: 0 }, phrasesDe))).toBe(
      'als kein Junk markieren'
    );
  });

  it('shows missing values instead of empty text', () => {
    for (const action of [
      { type: 'move' },
      { type: 'tag', value: '' },
      { type: 'forward', value: '' },
      { type: 'priority' },
    ] as Action[]) {
      const segments = describeAction(action, phrasesEn);
      expect(
        // A missing folder is named as such; other missing values show an ellipsis.
        segments.some(
          (s) =>
            s.kind === 'missing' && s.text === (action.type === 'move' ? '(choose a folder)' : '…')
        ),
        action.type
      ).toBe(true);
    }
  });

  it('handles unknown actions', () => {
    expect(describeAction({ type: 'unknown' }, phrasesDe)).toEqual([
      { kind: 'verb', text: phrasesDe.unknownAction },
    ]);
  });
});

describe('segmentsToText', () => {
  it('concatenates, collapses whitespace and trims', () => {
    const segments: Segment[] = [
      { kind: 'kw', text: '  If  ' },
      { kind: 'value', text: 'a\n b' },
      { kind: 'text', text: '  .  ' },
    ];
    expect(segmentsToText(segments)).toBe('If a b .');
    expect(segmentsToText([])).toBe('');
  });
});

function sampleAction(type: Action['type']): Action {
  switch (type) {
    case 'move':
    case 'copy':
      return { type, folder: folder('Ordner') };
    case 'tag':
      return { type, value: '$label1' };
    case 'priority':
      return { type, value: 'high' };
    case 'junkScore':
      return { type, value: 100 };
    case 'forward':
      return { type, value: 'a@b.de' };
    case 'reply':
      // The value Thunderbird stores for a reply template.
      return {
        type,
        value: 'mailbox://nobody@Local%20Folders/Templates?messageId=a@b&subject=Abwesend',
      };
    case 'custom':
      return { type, value: 'x' };
    default:
      return { type };
  }
}

function sampleValue(field: FieldId, op: OperatorId): Term['value'] {
  switch (valueKind({ field, op })) {
    case 'none':
      return null;
    case 'number':
      return 5;
    case 'date':
      return '2026-12-05';
    case 'priority':
      return 'high';
    case 'status':
      return 'read';
    case 'junk':
      return 'junk';
    case 'tag':
      return '$label1';
    case 'addressBook':
      return 'moz-abdirectory://abook.sqlite';
    default:
      return 'Beispiel';
  }
}

describe.each([
  ['German', phrasesDe],
  ['English', phrasesEn],
] as const)('phrase tables (%s)', (_name, phrases) => {
  const placeholder = /\{[^}]*\}/;
  const header = (field: FieldId): Pick<Term, 'header'> =>
    field === 'header' ? { header: 'X-Test' } : {};

  it('every text field and text operator combination renders without leftovers', () => {
    for (const field of TEXT_FIELDS) {
      for (const op of Object.keys(phrases.textOps) as OperatorId[]) {
        const term: Term = {
          field,
          op,
          value: sampleValue(field, op),
          ...header(field),
        };
        const out = segmentsToText(describeTerm(term, phrases));
        expect(out, `${field}.${op}`).not.toMatch(placeholder);
        expect(out, `${field}.${op}`).not.toBe(phrases.unknownTerm);
        expect(out, `${field}.${op}`).not.toContain('…');
        expect(out.length).toBeGreaterThan(5);
        if (valueKind(term) === 'text') {
          expect(out, `${field}.${op}`).toContain('Beispiel');
        }
        if (field === 'header') {
          expect(out, `${field}.${op}`).toContain('X-Test');
        }
      }
    }
  });

  it('every special phrase refers to a real field and operator and renders cleanly', () => {
    for (const key of Object.keys(phrases.special)) {
      // A "#one" suffix marks the singular variant of the same phrase.
      const [field, op] = key.replace(/#one$/, '').split('.') as [FieldId, OperatorId];
      expect(FIELDS as readonly string[], key).toContain(field);
      expect(OPERATORS as readonly string[], key).toContain(op);
      const term: Term = { field, op, value: sampleValue(field, op) };
      const out = segmentsToText(describeTerm(term, phrases));
      expect(out, key).not.toMatch(placeholder);
      expect(out, key).not.toContain('…');
      expect(out, key).not.toBe(phrases.unknownTerm);
    }
  });

  it('a special phrase has {value} exactly when its operator takes a value', () => {
    for (const [key, template] of Object.entries(phrases.special)) {
      // A "#one" suffix marks the singular variant of the same phrase.
      const [field, op] = key.replace(/#one$/, '').split('.') as [FieldId, OperatorId];
      const takesValue = valueKind({ field, op }) !== 'none';
      expect(template.includes('{value}'), key).toBe(takesValue);
    }
  });

  it('text phrases have {value} exactly when the operator takes a value', () => {
    for (const [op, template] of Object.entries(phrases.textOps)) {
      expect(template.includes('{value}'), op).toBe(
        valueKind({ field: 'from', op: op as OperatorId }) !== 'none'
      );
      expect(template).toContain('{field}');
    }
  });

  it('every action type has a phrase and renders without placeholders', () => {
    for (const type of ACTION_TYPES) {
      if (type === 'junkScore') {
        expect(phrases.junk.junk).toBeTruthy();
        expect(phrases.junk.notJunk).toBeTruthy();
        continue;
      }
      expect(phrases.actions[type], type).toBeTruthy();
      const out = segmentsToText(describeAction(sampleAction(type), phrases));
      expect(out, type).not.toMatch(placeholder);
      expect(out, type).not.toContain('…');
      expect(out.length, type).toBeGreaterThan(3);
    }
  });

  it('every priority, status and junk value has a label', () => {
    for (const key of ['lowest', 'low', 'normal', 'high', 'highest'] as const) {
      expect(phrases.priority[key]).toBeTruthy();
    }
    for (const key of ['read', 'replied', 'starred', 'forwarded', 'new'] as const) {
      expect(phrases.status[key]).toBeTruthy();
    }
  });

  it('full rules never leak placeholders or "undefined"', () => {
    const terms: Term[] = [
      { field: 'from', op: 'contains', value: 'x' },
      { field: 'size', op: 'greaterThan', value: 2048 },
      { field: 'date', op: 'before', value: '2026-01-31' },
      { field: 'header', header: 'List-Id', op: 'endsWith', value: '.org' },
    ];
    const actions = ACTION_TYPES.map(sampleAction);
    const out = text(rule({ terms, actions }), phrases);
    expect(out).not.toMatch(placeholder);
    expect(out).not.toContain('undefined');
    expect(out).not.toContain('NaN');
    expect(out).not.toContain('  ');
    expect(out.endsWith('.')).toBe(true);
  });

  it('the stop action is the last thing said whatever its position', () => {
    for (const position of [0, 1, 2]) {
      const actions: Action[] = [{ type: 'markRead' }, { type: 'star' }];
      actions.splice(position, 0, { type: 'stop' });
      const out = text(rule({ match: 'everything', actions }), phrases);
      expect(out.endsWith(`${phrases.actions.stop}.`)).toBe(true);
      expect(out).toContain(`, ${phrases.afterwards} ${phrases.actions.stop}`);
    }
  });
});
