import { describe, expect, it } from 'vitest';
import {
  commonPhrases,
  coverageOf,
  domainOf,
  extractAddress,
  findCommonalities,
  parseListId,
  stripReplyPrefix,
  suggestFolderName,
  suggestMatchMode,
} from '../../src/shared/commonality';
import type { Candidate, SampleMessage } from '../../src/shared/commonality';

function msg(id: number, partial: Partial<SampleMessage>): SampleMessage {
  return { id, author: '', recipients: [], ccList: [], subject: '', ...partial };
}

const kinds = (candidates: Candidate[]) => candidates.map((c) => c.kind);
const byKind = (candidates: Candidate[], kind: Candidate['kind']) =>
  candidates.filter((c) => c.kind === kind);

describe('extractAddress', () => {
  it('prefers the bracketed address and lower-cases it', () => {
    expect(extractAddress('Jira <JIRA@Corp.Example.com>')).toBe('jira@corp.example.com');
    expect(extractAddress('"Doe, John" <John.Doe@Example.COM>')).toBe('john.doe@example.com');
  });

  it('handles MIME encoded display names', () => {
    expect(extractAddress('=?UTF-8?Q?M=C3=BCller=2C_Hans?= <h.mueller@corp.de>')).toBe(
      'h.mueller@corp.de'
    );
    expect(extractAddress('=?utf-8?B?5pel5pys?= <taro@example.jp>')).toBe('taro@example.jp');
  });

  it('does not take an address from the display name when brackets exist', () => {
    expect(extractAddress('"boss@corp.de" <attacker@evil.test>')).toBe('attacker@evil.test');
  });

  it('accepts a bare address, with quotes and surrounding noise', () => {
    expect(extractAddress('alerts@mon.corp.de')).toBe('alerts@mon.corp.de');
    expect(extractAddress('  "Alerts@Mon.Corp.de" ')).toBe('alerts@mon.corp.de');
    expect(extractAddress('mailto:a@b.com')).toBe('a@b.com');
    expect(extractAddress('a+tag@b.com (Alice)')).toBe('a+tag@b.com');
  });

  it('returns an empty string when there is no address', () => {
    expect(extractAddress('')).toBe('');
    expect(extractAddress('undisclosed-recipients:;')).toBe('');
    expect(extractAddress('Just a name')).toBe('');
  });

  it('keeps apostrophes in a bare address', () => {
    expect(extractAddress("liam.o'brien@example.ie")).toBe("liam.o'brien@example.ie");
  });

  it('keeps apostrophes in the bracketed form', () => {
    expect(extractAddress("Liam <liam.o'brien@example.ie>")).toBe("liam.o'brien@example.ie");
  });
});

describe('domainOf', () => {
  it('returns everything after the last @', () => {
    expect(domainOf('a@b.com')).toBe('b.com');
    expect(domainOf('a@b@c.com')).toBe('c.com');
  });

  it('returns an empty string without @', () => {
    expect(domainOf('nope')).toBe('');
    expect(domainOf('')).toBe('');
  });
});

describe('parseListId', () => {
  it('splits name and identifier', () => {
    expect(parseListId('Dev Team <dev.lists.example.org>')).toEqual({
      id: 'dev.lists.example.org',
      name: 'Dev Team',
    });
    expect(parseListId('"Dev, Team" <dev.lists.example.org>')).toEqual({
      id: 'dev.lists.example.org',
      name: 'Dev, Team',
    });
    expect(parseListId('<jira.corp.example.com>')).toEqual({
      id: 'jira.corp.example.com',
      name: '',
    });
  });

  it('accepts a bare identifier', () => {
    expect(parseListId('  lists.example.org ')).toEqual({ id: 'lists.example.org', name: '' });
  });

  it('rejects empty and malformed values', () => {
    expect(parseListId('')).toBeNull();
    expect(parseListId('   ')).toBeNull();
    expect(parseListId('two words')).toBeNull();
    expect(parseListId('Name <has space>')).toBeNull();
  });

  it('rejects an empty angle bracket pair', () => {
    expect(parseListId('<>')).toBeNull();
  });
});

describe('stripReplyPrefix', () => {
  it('removes English and German reply and forward prefixes, also stacked', () => {
    expect(stripReplyPrefix('Re: Hello')).toBe('Hello');
    expect(stripReplyPrefix('AW: Hello')).toBe('Hello');
    expect(stripReplyPrefix('WG: AW: Re: Hello')).toBe('Hello');
    expect(stripReplyPrefix('Fwd: FW: Hello')).toBe('Hello');
    expect(stripReplyPrefix('SV: VS Hello'.replace('VS ', ''))).toBe('Hello');
    expect(stripReplyPrefix('Antwort: Hello')).toBe('Hello');
    expect(stripReplyPrefix('RE[2]: Hello')).toBe('Hello');
    expect(stripReplyPrefix('  re : Hello')).toBe('Hello');
  });

  it('keeps bracket tags and the rest of the subject', () => {
    expect(stripReplyPrefix('Re: [JIRA] (PT-1) Login: broken')).toBe('[JIRA] (PT-1) Login: broken');
  });

  it('does not eat words that merely start like a prefix', () => {
    expect(stripReplyPrefix('RECOVERY: web01 up')).toBe('RECOVERY: web01 up');
    expect(stripReplyPrefix('Reminder: Meeting')).toBe('Reminder: Meeting');
    expect(stripReplyPrefix('Awesome news')).toBe('Awesome news');
    expect(stripReplyPrefix('Report Re: x')).toBe('Report Re: x');
  });

  it('handles a bare prefix and an empty subject', () => {
    expect(stripReplyPrefix('Re:')).toBe('');
    expect(stripReplyPrefix('')).toBe('');
  });
});

describe('commonPhrases', () => {
  it('needs at least two subjects', () => {
    expect(commonPhrases([])).toEqual([]);
    expect(commonPhrases(['Login page broken'])).toEqual([]);
  });

  it('finds the longest shared run of words, ignoring reply prefixes and leading tags', () => {
    expect(
      commonPhrases([
        '[JIRA] (PT-1) Login page broken',
        'Re: [JIRA] (PT-2) Login page slow',
        'AW: [JIRA] (PT-3) Login page layout',
      ])
    ).toEqual(['Login page']);
  });

  it('matches case-insensitively and returns the casing of the first subject', () => {
    expect(commonPhrases(['Monthly Invoice ready', 'monthly invoice overdue'])).toEqual([
      'Monthly Invoice',
    ]);
  });

  it('drops runs made only of numbers or filler words', () => {
    expect(commonPhrases(['Meeting 2026-12-01', 'Meeting 2026-12-02'])).toEqual(['Meeting']);
    expect(commonPhrases(['1234 5678', '1234 9999'])).toEqual([]);
    expect(commonPhrases(['the and with', 'the and with'])).toEqual([]);
    expect(commonPhrases(['Der Hallo', 'Der Hallo'])).toEqual([]);
  });

  it('requires every subject to contain the phrase', () => {
    expect(
      commonPhrases(['Server Backup finished', 'Server Backup failed', 'Weekly report'])
    ).toEqual([]);
  });

  it('does not match inside longer words', () => {
    expect(commonPhrases(['Mailbox quota', 'Email quota exceeded'])).toEqual(['quota']);
  });

  it('respects the limit', () => {
    const subjects = ['Alpha1 Bravo2 xx Charlie3', 'Charlie3 yy Alpha1 zz Bravo2'];
    expect(commonPhrases(subjects, 2)).toHaveLength(2);
    expect(commonPhrases(subjects, 1)).toHaveLength(1);
    expect(commonPhrases(subjects, 5).sort()).toEqual(['Alpha1', 'Bravo2', 'Charlie3']);
  });

  it('does not report a sub-phrase of a phrase it already found', () => {
    const result = commonPhrases(['Disk usage warning for host', 'Disk usage warning from db']);
    expect(result).toEqual(['Disk usage warning']);
  });
});

describe('findCommonalities', () => {
  const me = 'me@corp.example.com';

  const jira = [
    msg(1, {
      author: 'Jira <jira@corp.example.com>',
      recipients: [me],
      subject: '[JIRA] (PT-1) Login page broken',
    }),
    msg(2, {
      author: 'Jira <jira@corp.example.com>',
      recipients: [me],
      subject: '[JIRA] (PT-2) Login page timeout',
    }),
    msg(3, {
      author: 'Jira <jira@corp.example.com>',
      recipients: [me],
      subject: 'Re: [JIRA] (PT-3) Login page layout',
    }),
  ];

  it('returns nothing for an empty selection', () => {
    expect(findCommonalities([])).toEqual([]);
  });

  it('proposes sender, tag, domain and phrase for Jira notifications, narrow first', () => {
    const result = findCommonalities(jira, { ownAddresses: [me] });
    expect(kinds(result)).toEqual([
      'sender',
      'subjectTag',
      'domain',
      'subjectPhrase',
      'directToMe',
    ]);
    for (const candidate of result) {
      expect(candidate.covers.sort()).toEqual([1, 2, 3]);
    }
    expect(result[0]).toMatchObject({
      key: 'sender:jira@corp.example.com',
      value: 'jira@corp.example.com',
      terms: [{ field: 'from', op: 'is', value: 'jira@corp.example.com' }],
    });
    expect(byKind(result, 'subjectTag')[0]).toMatchObject({
      value: '[JIRA]',
      terms: [{ field: 'subject', op: 'contains', value: '[JIRA]' }],
    });
    expect(byKind(result, 'domain')[0]).toMatchObject({
      value: 'corp.example.com',
      broad: false,
      terms: [{ field: 'from', op: 'endsWith', value: '@corp.example.com' }],
    });
    expect(byKind(result, 'subjectPhrase')[0]?.value).toBe('Login page');
  });

  it('flags "directly to me" as broad and sorts it last', () => {
    const result = findCommonalities(jira, { ownAddresses: [me] });
    const last = result[result.length - 1]!;
    expect(last.kind).toBe('directToMe');
    expect(last.broad).toBe(true);
    expect(
      byKind(findCommonalities(jira, { ownAddresses: [me, 'me2@corp.example.com'] }), 'directToMe')
    ).toEqual([]);
  });

  it('never proposes the user as a recipient of their own mail', () => {
    const result = findCommonalities(jira, { ownAddresses: [me.toUpperCase()] });
    expect(byKind(result, 'recipient')).toEqual([]);
  });

  it('does not propose recipients, direct-to-me or phrases for a single message', () => {
    const result = findCommonalities([jira[0]!]);
    expect(kinds(result)).toEqual(['sender', 'subjectTag', 'domain']);
    expect(findCommonalities([jira[0]!], { ownAddresses: [me] }).map((c) => c.kind)).not.toContain(
      'directToMe'
    );
  });

  it('lists everything for a single message, including a broad free-mail domain', () => {
    const result = findCommonalities([
      msg(7, { author: 'Alice <alice@gmail.com>', subject: 'Hallo' }),
    ]);
    expect(kinds(result)).toEqual(['sender', 'domain']);
    expect(result[0]?.broad).toBeFalsy();
    expect(result[1]).toMatchObject({ kind: 'domain', value: 'gmail.com', broad: true });
  });

  it('flags free-mail domains as broad and puts them after specific proposals', () => {
    const result = findCommonalities([
      msg(1, { author: 'a@gmail.com', subject: 'x' }),
      msg(2, { author: 'b@gmail.com', subject: 'y' }),
      msg(3, { author: 'c@gmail.com', subject: 'z' }),
    ]);
    expect(kinds(result)).toEqual(['domain']);
    expect(result[0]?.broad).toBe(true);
    for (const domain of [
      'gmx.de',
      'web.de',
      't-online.de',
      'outlook.com',
      'icloud.com',
      'proton.me',
    ]) {
      const one = findCommonalities([
        msg(1, { author: `a@${domain}` }),
        msg(2, { author: `b@${domain}` }),
      ]);
      expect(byKind(one, 'domain')[0]?.broad, domain).toBe(true);
    }
    const corp = findCommonalities([
      msg(1, { author: 'a@corp.de' }),
      msg(2, { author: 'b@corp.de' }),
    ]);
    expect(byKind(corp, 'domain')[0]?.broad).toBe(false);
  });

  it('puts a broad candidate after a narrower one even when it covers more', () => {
    const result = findCommonalities([
      msg(1, { author: 'shop@gmail.com', subject: 'Order shipped' }),
      msg(2, { author: 'shop@gmail.com', subject: 'Order delivered' }),
      msg(3, { author: 'other@gmail.com', subject: 'Order cancelled' }),
    ]);
    const order = kinds(result);
    expect(order).toContain('sender');
    expect(order.at(-1)).toBe('domain');
    expect(result.at(-1)?.covers).toHaveLength(3);
    expect(result.at(-1)?.broad).toBe(true);
    expect(result.find((c) => c.kind === 'sender')).toMatchObject({ value: 'shop@gmail.com' });
  });

  it('detects a mailing list from the List-Id header', () => {
    const list = (id: number, from: string) =>
      msg(id, {
        author: `${from} <${from}@example.org>`,
        subject: `[dev] topic ${id}`,
        headers: { 'list-id': ['Dev Team <Dev.Lists.Example.org>'] },
      });
    const result = findCommonalities([list(1, 'anna'), list(2, 'ben'), list(3, 'carl')]);
    const candidate = byKind(result, 'list')[0]!;
    expect(candidate).toMatchObject({
      key: 'list:dev.lists.example.org',
      value: 'Dev.Lists.Example.org',
      label: 'Dev Team',
      terms: [
        { field: 'header', header: 'List-Id', op: 'contains', value: 'Dev.Lists.Example.org' },
      ],
    });
    expect(candidate.covers.sort()).toEqual([1, 2, 3]);
    expect(result[0]?.kind).toBe('list');
    expect(byKind(result, 'sender')).toEqual([]);
  });

  it('merges list ids that differ only in case', () => {
    const result = findCommonalities([
      msg(1, { headers: { 'list-id': ['<A.example.org>'] } }),
      msg(2, { headers: { 'list-id': ['<a.example.org>'] } }),
    ]);
    expect(byKind(result, 'list')).toHaveLength(1);
    expect(byKind(result, 'list')[0]?.covers).toEqual([1, 2]);
  });

  it('detects shouted monitoring prefixes and tolerates partial coverage', () => {
    const mon = (id: number, subject: string) =>
      msg(id, { author: 'Nagios <nagios@mon.corp.de>', subject });
    const result = findCommonalities([
      mon(1, 'PROBLEM: web01 down'),
      mon(2, 'Re: PROBLEM: db02 down'),
      mon(3, 'RECOVERY: web01 up'),
    ]);
    const prefix = byKind(result, 'subjectPrefix')[0]!;
    expect(prefix).toMatchObject({
      key: 'subjectPrefix:PROBLEM:',
      value: 'PROBLEM:',
      terms: [{ field: 'subject', op: 'beginsWith', value: 'PROBLEM:' }],
    });
    expect(prefix.covers.sort()).toEqual([1, 2]);
    expect(byKind(result, 'sender')[0]?.covers).toHaveLength(3);
    // Nothing is common to all three subjects, so no phrase.
    expect(byKind(result, 'subjectPhrase')).toEqual([]);
  });

  it('recognises a shouted keyword followed by a dash as a prefix', () => {
    const result = findCommonalities([
      msg(1, { author: 'n@mon.corp.de', subject: 'RECOVERY - web01 up' }),
      msg(2, { author: 'n@mon.corp.de', subject: 'RECOVERY - db02 up' }),
    ]);
    expect(byKind(result, 'subjectPrefix')).toHaveLength(1);
  });

  it('ignores one-character tags and ordinary capitalised words as prefixes', () => {
    const result = findCommonalities([
      msg(1, { subject: '[x] Re: hi' }),
      msg(2, { subject: '[x] Re: ho' }),
      msg(3, { subject: 'Hello: there' }),
    ]);
    expect(byKind(result, 'subjectTag')).toEqual([]);
    expect(byKind(result, 'subjectPrefix')).toEqual([]);
  });

  it('applies the coverage threshold and minShare', () => {
    const four = [
      msg(1, { author: 'a@x.com', subject: 'Alpha' }),
      msg(2, { author: 'a@x.com', subject: 'Beta' }),
      msg(3, { author: 'b@y.com', subject: 'Gamma' }),
      msg(4, { author: 'c@z.com', subject: 'Delta' }),
    ];
    expect(byKind(findCommonalities(four), 'sender').map((c) => c.value)).toEqual(['a@x.com']);
    expect(findCommonalities(four, { minShare: 0.75 })).toEqual([]);
    expect(
      byKind(findCommonalities(four, { minShare: 0.1 }), 'sender').map((c) => c.value)
    ).toEqual(['a@x.com']);
    // Two messages: both must agree, a lone match is not a commonality.
    const two = [msg(1, { author: 'a@x.com' }), msg(2, { author: 'b@y.com' })];
    expect(findCommonalities(two)).toEqual([]);
  });

  it('distinguishes "I am only in CC" from "directly to me"', () => {
    const messages = [
      msg(1, { author: 'boss@x.de', recipients: ['me@x.de'], ccList: ['team@x.de'] }),
      msg(2, { author: 'a@x.de', recipients: ['team@x.de'], ccList: ['Me <ME@x.de>'] }),
      msg(3, { author: 'b@x.de', recipients: ['team@x.de'], ccList: ['me@x.de'] }),
    ];
    const result = findCommonalities(messages, { ownAddresses: ['me@x.de'] });
    const onlyCc = byKind(result, 'onlyCc')[0]!;
    expect(onlyCc.covers.sort()).toEqual([2, 3]);
    expect(onlyCc.terms).toEqual([
      { field: 'cc', op: 'contains', value: 'me@x.de' },
      { field: 'to', op: 'notContains', value: 'me@x.de' },
    ]);
    expect(byKind(result, 'directToMe')).toEqual([]);
    const team = byKind(result, 'recipient').find((c) => c.value === 'team@x.de')!;
    expect(team.covers.sort()).toEqual([1, 2, 3]);
    expect(team.terms).toEqual([{ field: 'toOrCc', op: 'contains', value: 'team@x.de' }]);
    expect(byKind(result, 'recipient').map((c) => c.value)).not.toContain('me@x.de');
  });

  it('a message with me in To and CC is direct, not CC-only', () => {
    const result = findCommonalities(
      [
        msg(1, { recipients: ['me@x.de'], ccList: ['me@x.de'] }),
        msg(2, { recipients: ['me@x.de'], ccList: [] }),
      ],
      { ownAddresses: ['me@x.de'] }
    );
    expect(byKind(result, 'onlyCc')).toEqual([]);
    expect(byKind(result, 'directToMe')[0]?.covers).toEqual([1, 2]);
  });

  it('offers CC-only for a single message when the user is only in CC', () => {
    const result = findCommonalities(
      [msg(1, { author: 'a@x.de', recipients: ['team@x.de'], ccList: ['me@x.de'] })],
      { ownAddresses: ['me@x.de'] }
    );
    expect(byKind(result, 'onlyCc')).toHaveLength(1);
    expect(byKind(result, 'recipient').map((c) => c.value)).toEqual(['team@x.de']);
  });

  it('produces unique, stable keys independent of message order', () => {
    const forward = findCommonalities(jira, { ownAddresses: [me] });
    const reversed = findCommonalities([...jira].reverse(), { ownAddresses: [me] });
    expect(new Set(forward.map((c) => c.key)).size).toBe(forward.length);
    expect(reversed.map((c) => c.key)).toEqual(forward.map((c) => c.key));
  });

  it('survives messages without author, recipients or subject', () => {
    const result = findCommonalities([msg(1, {}), msg(2, {})]);
    expect(result).toEqual([]);
  });

  it('links sender and domain proposals through the same group', () => {
    const result = findCommonalities(jira);
    expect(byKind(result, 'sender')[0]?.group).toBe('corp.example.com');
    expect(byKind(result, 'domain')[0]?.group).toBe('corp.example.com');
  });
});

describe('suggestMatchMode', () => {
  const candidate = (covers: number[]): Candidate => ({
    key: 'k',
    kind: 'sender',
    value: 'v',
    covers,
    terms: [],
  });

  it('is "all" for fewer than two confirmed proposals', () => {
    expect(suggestMatchMode([], 3)).toBe('all');
    expect(suggestMatchMode([candidate([1])], 3)).toBe('all');
  });

  it('is "all" when every confirmed proposal covers the whole selection', () => {
    expect(suggestMatchMode([candidate([1, 2, 3]), candidate([1, 2, 3])], 3)).toBe('all');
  });

  it('is "any" when proposals cover different parts of the selection', () => {
    expect(suggestMatchMode([candidate([1, 2]), candidate([3])], 3)).toBe('any');
    expect(suggestMatchMode([candidate([1, 2, 3]), candidate([3])], 3)).toBe('any');
  });
});

describe('coverageOf', () => {
  const a: Candidate = { key: 'a', kind: 'sender', value: 'a', covers: [1, 2], terms: [] };
  const b: Candidate = { key: 'b', kind: 'domain', value: 'b', covers: [2, 3], terms: [] };

  it('intersects for all and unites for any, in selection order', () => {
    expect(coverageOf([a, b], 'all', [1, 2, 3, 4])).toEqual([2]);
    expect(coverageOf([a, b], 'any', [4, 3, 2, 1])).toEqual([3, 2, 1]);
  });

  it('covers nothing without confirmed proposals, in either mode', () => {
    expect(coverageOf([], 'all', [1, 2])).toEqual([]);
    expect(coverageOf([], 'any', [1, 2])).toEqual([]);
  });

  it('ignores ids that are not part of the selection', () => {
    expect(coverageOf([a], 'any', [2, 9])).toEqual([2]);
  });
});

describe('suggestFolderName', () => {
  const c = (kind: Candidate['kind'], value: string, label?: string): Candidate => ({
    key: `${kind}:${value}`,
    kind,
    value,
    label,
    covers: [],
    terms: [],
  });

  it('returns an empty name for no proposals', () => {
    expect(suggestFolderName([])).toBe('');
  });

  it('uses the list name, or the first label of the list id', () => {
    expect(suggestFolderName([c('list', 'dev.lists.example.org', 'Dev Team')])).toBe('Dev Team');
    expect(suggestFolderName([c('list', 'dev.lists.example.org')])).toBe('dev');
  });

  it('names sender and domain folders after the organisation, capitalised', () => {
    expect(suggestFolderName([c('sender', 'news@heise.de')])).toBe('Heise');
    expect(suggestFolderName([c('domain', 'mail.heise.de')])).toBe('Heise');
    expect(suggestFolderName([c('domain', 'github.com')])).toBe('Github');
  });

  it('skips multi-part public suffixes like co.uk', () => {
    expect(suggestFolderName([c('sender', 'billing@shop.example.co.uk')])).toBe('Example');
  });

  it('strips the brackets and the colon from tags and prefixes', () => {
    expect(suggestFolderName([c('subjectTag', '[JIRA]')])).toBe('JIRA');
    expect(suggestFolderName([c('subjectPrefix', 'PROBLEM:')])).toBe('PROBLEM');
  });

  it('falls back to the raw value for other kinds and only looks at the first proposal', () => {
    expect(suggestFolderName([c('subjectPhrase', 'Login page'), c('sender', 'a@b.de')])).toBe(
      'Login page'
    );
    expect(suggestFolderName([c('recipient', 'team@x.de')])).toBe('team@x.de');
  });

  it('copes with a domain without dots', () => {
    expect(suggestFolderName([c('sender', 'root@localhost')])).toBe('Localhost');
  });
});
