import { describe, expect, it } from 'vitest';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ImportError,
  cleanRule,
  exportRules,
  parseExport,
  retargetFolders,
  serializeExport,
} from '../../src/shared/transfer';
import type { ExportFile } from '../../src/shared/transfer';
import { emptyRule } from '../../src/shared/model';
import type { Rule } from '../../src/shared/model';

const account = { id: 'acc1', name: 'Work' };
const now = new Date('2026-12-19T10:00:00.000Z');

function newsletter(): Rule {
  return {
    name: 'Newsletter',
    enabled: true,
    match: 'all',
    terms: [
      { field: 'from', op: 'endsWith', value: '@heise.de' },
      { field: 'header', header: 'List-Id', op: 'contains', value: 'news.heise.de' },
      { field: 'size', op: 'greaterThan', value: 100 },
      { field: 'hasAttachment', op: 'is', value: null },
    ],
    actions: [
      {
        type: 'move',
        folder: { accountId: 'acc1', path: 'INBOX/News', name: 'News', uri: 'imap://x/INBOX/News' },
      },
      { type: 'tag', value: '$label1' },
      { type: 'stop' },
    ],
    triggers: {
      manual: true,
      incoming: 'afterJunk',
      archive: true,
      afterSend: false,
      periodic: true,
    },
    lock: null,
  };
}

function importError(text: string): ImportError {
  try {
    parseExport(text);
  } catch (error) {
    expect(error).toBeInstanceOf(ImportError);
    return error as ImportError;
  }
  throw new Error('expected parseExport to throw');
}

function fileWith(rules: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: '2026-01-01T00:00:00.000Z',
    account,
    rules,
    ...extra,
  });
}

describe('exportRules', () => {
  it('writes the format header and the rules', () => {
    const { file, skipped } = exportRules(account, [newsletter()], now);
    expect(file).toMatchObject({
      format: 'thunderule-rules',
      version: 1,
      exportedAt: '2026-12-19T10:00:00.000Z',
      account,
    });
    expect(file.rules).toEqual([newsletter()].map(cleanRule));
    expect(skipped).toEqual([]);
  });

  it('skips locked rules and reports their names', () => {
    const locked = { ...newsletter(), name: 'Locked', lock: 'grouping' as const };
    const mixed = { ...newsletter(), name: 'Mixed', lock: 'mixedBoolean' as const };
    const { file, skipped } = exportRules(account, [newsletter(), locked, mixed], now);
    expect(file.rules.map((rule) => rule.name)).toEqual(['Newsletter']);
    expect(skipped).toEqual(['Locked', 'Mixed']);
  });

  it('leaves out list bookkeeping and the lock field', () => {
    const stored = { ...newsletter(), index: 3, accountId: 'acc1', temporary: true } as Rule;
    const { file } = exportRules(account, [stored], now);
    expect(Object.keys(file.rules[0]!)).toEqual([
      'name',
      'enabled',
      'match',
      'terms',
      'actions',
      'triggers',
    ]);
  });

  it('drops runtime-only folder flags such as "missing"', () => {
    const rule = newsletter();
    rule.actions[0]!.folder!.missing = true;
    const { file } = exportRules(account, [rule], now);
    expect(file.rules[0]!.actions[0]!.folder).not.toHaveProperty('missing');
  });

  it('exports an empty list', () => {
    expect(exportRules(account, [], now).file.rules).toEqual([]);
  });

  it('does not mutate or alias the input', () => {
    const source = newsletter();
    const { file } = exportRules(account, [source], now);
    file.rules[0]!.terms[0]!.value = 'changed';
    file.rules[0]!.actions[0]!.folder!.path = 'changed';
    expect(source.terms[0]!.value).toBe('@heise.de');
    expect(source.actions[0]!.folder!.path).toBe('INBOX/News');
  });
});

describe('serializeExport', () => {
  it('is stable: same rules, same text, regardless of key order in the input', () => {
    const a = serializeExport(exportRules(account, [newsletter()], now).file);
    const reordered: Rule = {
      lock: null,
      triggers: {
        periodic: true,
        afterSend: false,
        archive: true,
        incoming: 'afterJunk',
        manual: true,
      },
      actions: [
        {
          value: undefined,
          folder: {
            uri: 'imap://x/INBOX/News',
            name: 'News',
            path: 'INBOX/News',
            accountId: 'acc1',
          },
          type: 'move',
        },
        { value: '$label1', type: 'tag' },
        { type: 'stop' },
      ],
      terms: newsletter().terms.map((term) => ({
        value: term.value,
        op: term.op,
        field: term.field,
        ...(term.header ? { header: term.header } : {}),
      })),
      match: 'all',
      enabled: true,
      name: 'Newsletter',
    };
    const b = serializeExport(exportRules(account, [reordered], now).file);
    expect(b).toBe(a);
  });

  it('two exports differ only in the export time', () => {
    const first = serializeExport(exportRules(account, [newsletter()], now).file).split('\n');
    const later = new Date(now.getTime() + 86_400_000);
    const second = serializeExport(exportRules(account, [newsletter()], later).file).split('\n');
    const differing = first.filter((line, index) => line !== second[index]);
    expect(first).toHaveLength(second.length);
    expect(differing).toHaveLength(1);
    expect(differing[0]).toContain('exportedAt');
  });

  it('is pretty-printed with two spaces and ends with a newline', () => {
    const text = serializeExport(exportRules(account, [], now).file);
    expect(text.endsWith('\n')).toBe(true);
    expect(text.startsWith('{\n  "format": "thunderule-rules",\n  "version": 1,')).toBe(true);
  });

  it('writes header keys in a fixed order', () => {
    const keys = Object.keys(JSON.parse(serializeExport(exportRules(account, [], now).file)));
    expect(keys).toEqual(['format', 'version', 'exportedAt', 'account', 'rules']);
  });
});

describe('parseExport: accepting', () => {
  it('accepts its own output and reproduces the rules', () => {
    const rules = [newsletter(), { ...newsletter(), name: 'Second', match: 'any' as const }];
    const text = serializeExport(exportRules(account, rules, now).file);
    const parsed = parseExport(text);
    expect(parsed.account).toEqual(account);
    expect(parsed.exportedAt).toBe(now.toISOString());
    expect(parsed.version).toBe(1);
    expect(parsed.rules).toEqual(rules);
    expect(serializeExport(exportRules(parsed.account, parsed.rules, now).file)).toBe(text);
  });

  it('round-trips every action and field kind a rule can hold', () => {
    const rule: Rule = {
      ...emptyRule(),
      name: 'All',
      terms: [
        { field: 'date', op: 'before', value: '2026-01-01' },
        { field: 'custom', customId: 'other@addon', op: 'is', value: 'x' },
      ],
      actions: [
        { type: 'forward', value: 'a@b.de' },
        { type: 'junkScore', value: 0 },
        { type: 'custom', customId: 'other@addon', value: 'x' },
      ],
    };
    const parsed = parseExport(serializeExport(exportRules(account, [rule], now).file));
    expect(parsed.rules[0]).toEqual(rule);
  });

  it('fills in defaults for missing optional parts and trims the name', () => {
    const parsed = parseExport(
      fileWith([
        { name: '  Spaced  ', match: 'everything', terms: [], actions: [{ type: 'stop' }] },
      ])
    );
    expect(parsed.rules[0]).toEqual({
      name: 'Spaced',
      enabled: true,
      match: 'everything',
      terms: [],
      actions: [{ type: 'stop' }],
      triggers: {
        manual: true,
        incoming: 'beforeJunk',
        archive: false,
        afterSend: false,
        periodic: false,
      },
      lock: null,
    });
  });

  it('honours enabled:false and falls back to beforeJunk for invalid incoming values', () => {
    const parsed = parseExport(
      fileWith([
        {
          name: 'x',
          enabled: false,
          match: 'all',
          terms: [],
          actions: [],
          triggers: { incoming: 'sometimes', manual: false, archive: true },
        },
      ])
    );
    expect(parsed.rules[0]!.enabled).toBe(false);
    expect(parsed.rules[0]!.triggers).toEqual({
      manual: false,
      incoming: 'beforeJunk',
      archive: true,
      afterSend: false,
      periodic: false,
    });
    for (const incoming of ['off', 'afterJunk', 'beforeJunk']) {
      const again = parseExport(
        fileWith([{ name: 'x', match: 'all', terms: [], actions: [], triggers: { incoming } }])
      );
      expect(again.rules[0]!.triggers.incoming).toBe(incoming);
    }
  });

  it('never imports a lock, whatever the file says', () => {
    const parsed = parseExport(
      fileWith([{ name: 'x', match: 'all', terms: [], actions: [], lock: 'grouping' }])
    );
    expect(parsed.rules[0]!.lock).toBeNull();
  });

  it('tolerates missing metadata', () => {
    const parsed = parseExport(JSON.stringify({ format: EXPORT_FORMAT, version: 1, rules: [] }));
    expect(parsed).toEqual({
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: '',
      account: { id: '', name: '' },
      rules: [],
    });
  });

  it('accepts files from older versions', () => {
    expect(parseExport(fileWith([], { version: 0 })).version).toBe(0);
  });

  it('keeps unrelated extra properties out of terms and actions', () => {
    const parsed = parseExport(
      fileWith([
        {
          name: 'x',
          match: 'all',
          terms: [{ field: 'from', op: 'is', value: 'a', evil: true, __proto__: { polluted: 1 } }],
          actions: [{ type: 'stop', evil: true }],
        },
      ])
    );
    expect(parsed.rules[0]!.terms[0]).toEqual({ field: 'from', op: 'is', value: 'a' });
    expect(parsed.rules[0]!.actions[0]).toEqual({ type: 'stop' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('parseExport: rejecting', () => {
  it('notJson for text that is not JSON', () => {
    for (const text of ['', 'not json', '{', '{"format":']) {
      expect(importError(text).code, text).toBe('notJson');
    }
  });

  it('wrongFormat for JSON that is not a Thunderule export', () => {
    for (const text of [
      'null',
      '42',
      '"text"',
      '[]',
      '{}',
      JSON.stringify({ format: 'something-else', version: 1, rules: [] }),
      JSON.stringify({ format: EXPORT_FORMAT, version: 1 }),
      JSON.stringify({ format: EXPORT_FORMAT, version: 1, rules: 'no' }),
      JSON.stringify({ format: EXPORT_FORMAT, version: 1, rules: {} }),
    ]) {
      expect(importError(text).code, text).toBe('wrongFormat');
    }
  });

  it('newerVersion for a version this build does not know', () => {
    expect(importError(fileWith([], { version: 2 })).code).toBe('newerVersion');
    expect(importError(fileWith([], { version: 99 })).code).toBe('newerVersion');
    expect(importError(fileWith([], { version: '1' })).code).toBe('wrongFormat');
    expect(importError(fileWith([], { version: null })).code).toBe('wrongFormat');
    expect(importError(fileWith([], { version: 2 })).message).toContain('2');
  });

  it('invalidRule for each kind of broken rule, naming its position', () => {
    const base = { name: 'ok', match: 'all', terms: [], actions: [] };
    const bad: Record<string, unknown> = {
      'not an object': 'text',
      null: null,
      'no name': { ...base, name: undefined },
      'blank name': { ...base, name: '   ' },
      'numeric name': { ...base, name: 5 },
      'no match': { ...base, match: undefined },
      'unknown match': { ...base, match: 'some' },
      'terms not a list': { ...base, terms: {} },
      'actions not a list': { ...base, actions: 'stop' },
      'condition not an object': { ...base, terms: ['x'] },
      'unknown field': { ...base, terms: [{ field: 'nope', op: 'is', value: 'x' }] },
      'unknown as field': { ...base, terms: [{ field: 'unknown', op: 'is', value: 'x' }] },
      'unknown operator': { ...base, terms: [{ field: 'from', op: 'nope', value: 'x' }] },
      'missing value': { ...base, terms: [{ field: 'from', op: 'is' }] },
      'boolean value': { ...base, terms: [{ field: 'from', op: 'is', value: true }] },
      'object value': { ...base, terms: [{ field: 'from', op: 'is', value: { a: 1 } }] },
      'action not an object': { ...base, actions: [5] },
      'unknown action': { ...base, actions: [{ type: 'explode' }] },
      'unknown as action': { ...base, actions: [{ type: 'unknown' }] },
      'folder not an object': { ...base, actions: [{ type: 'move', folder: 'INBOX' }] },
    };
    for (const [label, rule] of Object.entries(bad)) {
      const error = importError(fileWith([base, rule]));
      expect(error.code, label).toBe('invalidRule');
      expect(error.message, label).toContain('rule 2');
    }
  });

  it('rejects the whole file when a single rule is invalid', () => {
    const good = { name: 'ok', match: 'all', terms: [], actions: [] };
    expect(importError(fileWith([good, { ...good, match: 'x' }, good])).code).toBe('invalidRule');
  });

  it('error carries a readable name and the code in its message', () => {
    const error = importError('nope');
    expect(error.name).toBe('ImportError');
    expect(error.message).toBe('notJson');
    expect(error).toBeInstanceOf(Error);
  });

  it('rejects actions whose value or folder path has the wrong type', () => {
    const base = { name: 'ok', match: 'all', terms: [] };
    for (const action of [
      { type: 'tag', value: { evil: true } },
      { type: 'tag', value: ['a'] },
      { type: 'move', folder: { accountId: 'a', path: 42 } },
      { type: 'move', folder: {} },
    ]) {
      expect(importError(fileWith([{ ...base, actions: [action] }])).code).toBe('invalidRule');
    }
  });

  it('reports a missing version as a wrong format, not as a newer version', () => {
    const text = JSON.stringify({ format: EXPORT_FORMAT, rules: [] });
    expect(importError(text).code).toBe('wrongFormat');
  });
});

describe('retargetFolders', () => {
  const rule = newsletter();
  const everything = () => true;

  it('moves folders of the source account to the target account', () => {
    const [result] = retargetFolders([rule], 'acc1', 'acc2', everything);
    expect(result!.actions[0]!.folder).toEqual({
      accountId: 'acc2',
      path: 'INBOX/News',
      name: 'News',
      uri: undefined,
      missing: false,
    });
  });

  it('asks about the path in the target account and flags absent folders without dropping them', () => {
    const seen: [string, string][] = [];
    const [result] = retargetFolders([rule], 'acc1', 'acc2', (accountId, path) => {
      seen.push([accountId, path]);
      return false;
    });
    expect(seen).toEqual([['acc2', 'INBOX/News']]);
    expect(result!.actions[0]!.folder).toMatchObject({ path: 'INBOX/News', missing: true });
  });

  it('keeps the uri when the account does not change', () => {
    const [result] = retargetFolders([rule], 'acc1', 'acc1', everything);
    expect(result!.actions[0]!.folder).toMatchObject({
      accountId: 'acc1',
      uri: 'imap://x/INBOX/News',
      missing: false,
    });
  });

  it('keeps folders that belong to a third account and checks them there', () => {
    const other: Rule = {
      ...rule,
      actions: [
        {
          type: 'move',
          folder: { accountId: 'acc3', path: 'Archive', uri: 'imap://third/Archive' },
        },
      ],
    };
    const seen: string[] = [];
    const [result] = retargetFolders([other], 'acc1', 'acc2', (accountId) => {
      seen.push(accountId);
      return true;
    });
    expect(seen).toEqual(['acc3']);
    expect(result!.actions[0]!.folder).toMatchObject({
      accountId: 'acc3',
      uri: 'imap://third/Archive',
      missing: false,
    });
  });

  it('clears a stale "missing" flag when the folder exists', () => {
    const stale = newsletter();
    stale.actions[0]!.folder!.missing = true;
    const [result] = retargetFolders([stale], 'acc1', 'acc2', everything);
    expect(result!.actions[0]!.folder!.missing).toBe(false);
  });

  it('leaves actions without folders and the other rule parts alone', () => {
    const [result] = retargetFolders([rule], 'acc1', 'acc2', everything);
    expect(result!.actions[1]).toEqual({ type: 'tag', value: '$label1' });
    expect(result!.actions[2]).toEqual({ type: 'stop' });
    expect(result!.terms).toEqual(rule.terms);
    expect(result!.name).toBe('Newsletter');
    expect(result!.triggers).toEqual(rule.triggers);
  });

  it('does not mutate its input', () => {
    const source = newsletter();
    retargetFolders([source], 'acc1', 'acc2', () => false);
    expect(source).toEqual(newsletter());
  });

  it('handles several rules and an empty list', () => {
    expect(retargetFolders([], 'a', 'b', everything)).toEqual([]);
    const result = retargetFolders([newsletter(), newsletter()], 'acc1', 'acc2', everything);
    expect(result).toHaveLength(2);
    expect(result.every((r) => r.actions[0]!.folder!.accountId === 'acc2')).toBe(true);
  });
});

describe('file shape', () => {
  it('ExportFile type matches the parsed result', () => {
    const file: ExportFile = parseExport(fileWith([]));
    expect(file.format).toBe(EXPORT_FORMAT);
  });
});
