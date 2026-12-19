import { describe, expect, it } from 'vitest';
import { DEFAULT_TRIGGERS, emptyRule, targetOf, toRule } from '../../src/shared/model';
import type { Rule, StoredRule } from '../../src/shared/model';

function stored(): StoredRule {
  return {
    name: 'Newsletter',
    enabled: false,
    match: 'any',
    terms: [
      { field: 'from', op: 'endsWith', value: '@heise.de' },
      {
        field: 'header',
        header: 'List-Id',
        op: 'contains',
        value: 'news.heise.de',
      },
      { field: 'custom', customId: 'x@addon', op: 'is', value: null },
    ],
    actions: [
      {
        type: 'move',
        folder: {
          accountId: 'a1',
          path: 'INBOX/News',
          name: 'News',
          uri: 'imap://x/INBOX/News',
        },
      },
      { type: 'tag', value: '$label1' },
      { type: 'stop' },
    ],
    triggers: {
      manual: false,
      incoming: 'afterJunk',
      archive: true,
      afterSend: true,
      periodic: true,
    },
    lock: 'unknownAction',
    accountId: 'a1',
    index: 7,
    temporary: true,
  };
}

describe('emptyRule', () => {
  it('starts enabled, match-all, unlocked and without conditions or actions', () => {
    expect(emptyRule()).toEqual({
      name: '',
      enabled: true,
      match: 'all',
      terms: [],
      actions: [],
      triggers: DEFAULT_TRIGGERS,
      lock: null,
    });
  });

  it('runs manually and on incoming mail by default, nothing else', () => {
    const { triggers } = emptyRule();
    expect(triggers.manual).toBe(true);
    expect(triggers.incoming).toBe('beforeJunk');
    expect(triggers.archive || triggers.afterSend || triggers.periodic).toBe(false);
  });

  it('returns independent objects on every call', () => {
    const a = emptyRule();
    const b = emptyRule();
    a.terms.push({ field: 'from', op: 'is', value: 'x' });
    a.triggers.manual = false;
    expect(b.terms).toEqual([]);
    expect(b.triggers.manual).toBe(true);
    expect(DEFAULT_TRIGGERS.manual).toBe(true);
  });
});

describe('targetOf', () => {
  it('keeps only index and name', () => {
    expect(targetOf(stored())).toEqual({ index: 7, name: 'Newsletter' });
  });

  it('does not trim or alter the name that guards against stale indexes', () => {
    expect(targetOf({ index: 0, name: '  spaced  ' })).toEqual({
      index: 0,
      name: '  spaced  ',
    });
  });
});

describe('toRule', () => {
  it('strips list bookkeeping (account, index, temporary)', () => {
    const rule = toRule(stored());
    expect(Object.keys(rule).sort()).toEqual(
      ['actions', 'enabled', 'lock', 'match', 'name', 'terms', 'triggers'].sort()
    );
  });

  it('keeps every field of the rule, including header, customId, folder and lock', () => {
    const source = stored();
    const rule = toRule(source);
    expect(rule.terms).toEqual(source.terms);
    expect(rule.actions[0]?.folder).toEqual(source.actions[0]?.folder);
    expect(rule.actions[1]?.value).toBe('$label1');
    expect(rule.triggers).toEqual(source.triggers);
    expect(rule.lock).toBe('unknownAction');
    expect(rule.enabled).toBe(false);
    expect(rule.match).toBe('any');
  });

  it('deep-copies terms, actions, folders and triggers', () => {
    const source = stored();
    const rule = toRule(source);
    rule.terms[0]!.value = 'changed';
    rule.actions[0]!.folder!.path = 'changed';
    rule.actions[1]!.value = 'changed';
    rule.triggers.manual = true;
    expect(source.terms[0]!.value).toBe('@heise.de');
    expect(source.actions[0]!.folder!.path).toBe('INBOX/News');
    expect(source.actions[1]!.value).toBe('$label1');
    expect(source.triggers.manual).toBe(false);
  });

  it('normalises a missing lock to null', () => {
    const rule: Rule = { ...emptyRule() };
    delete rule.lock;
    expect(toRule(rule).lock).toBeNull();
  });

  it('copes with actions without a folder', () => {
    const rule = { ...emptyRule(), actions: [{ type: 'markRead' as const }] };
    expect(toRule(rule).actions).toEqual([{ type: 'markRead' }]);
  });

  it('is idempotent', () => {
    const once = toRule(stored());
    expect(toRule(once)).toEqual(once);
  });
});
