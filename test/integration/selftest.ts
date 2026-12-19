/**
 * Integration self-test. It is bundled only into the test build
 * (`npm run build:test`) and runs inside a real, headless Thunderbird started
 * by scripts/integration.mjs. It exercises the experiment API against a
 * throw-away profile and reports every check on the console, where the
 * runner picks the lines up.
 */
import type { Rule, StoredRule } from '../../src/shared/model';
import { emptyRule, targetOf, toRule } from '../../src/shared/model';

const PREFIX = 'THUNDERULE-SELFTEST ';
const api = messenger.thunderule;

let passed = 0;
let failed = 0;

function report(data: Record<string, unknown>): void {
  // ASCII only, so the line survives whatever the console does to it.
  const json = JSON.stringify(data).replace(
    /[^\x20-\x7e]/g,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')
  );
  console.log(PREFIX + json);
}

function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passed++;
  } else {
    failed++;
  }
  report({ name, ok, detail: ok ? undefined : detail });
}

/** JSON with sorted keys, so comparisons ignore property order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item
  );
}

function equal(name: string, actual: unknown, expected: unknown): void {
  check(name, canonical(actual) === canonical(expected), { actual, expected });
}

async function rejects(name: string, code: string, action: () => Promise<unknown>): Promise<void> {
  try {
    await action();
    check(name, false, 'did not throw');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    check(name, message.startsWith(code), message);
  }
}

function mail(fields: Record<string, string>, body: string): File {
  const headers = {
    'MIME-Version': '1.0',
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Transfer-Encoding': '8bit',
    To: 'me@firma.example',
    ...fields,
  };
  const text =
    Object.entries(headers)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\r\n') +
    '\r\n\r\n' +
    body +
    '\r\n';
  return new File([text], 'message.eml', { type: 'message/rfc822' });
}

const FIXTURES: [Record<string, string>, string][] = [
  [
    {
      From: '"Example News" <news@example.org>',
      Subject: '[News] Daily digest 1',
      Date: 'Mon, 02 Nov 2026 08:00:00 +0100',
      'Message-ID': '<news-1@example.org>',
      'List-Id': 'Daily digest <daily.example.org>',
    },
    'alpha',
  ],
  [
    {
      From: '"Example News" <news@example.org>',
      Subject: '[News] Daily digest 2',
      Date: 'Tue, 03 Nov 2026 08:00:00 +0100',
      'Message-ID': '<news-2@example.org>',
      'List-Id': 'Daily digest <daily.example.org>',
    },
    'beta with the keyword zebrafinch inside',
  ],
  [
    {
      From: 'Jira <jira@tools.example.com>',
      Subject: '[JIRA] (PT-1) Finding reopened',
      Date: 'Wed, 04 Nov 2026 09:30:00 +0100',
      'Message-ID': '<jira-1@tools.example.com>',
    },
    'gamma',
  ],
  [
    {
      From: 'Jira <jira@tools.example.com>',
      Subject: '[JIRA] (PT-2) Comment added',
      Date: 'Thu, 05 Nov 2026 09:30:00 +0100',
      'Message-ID': '<jira-2@tools.example.com>',
      Cc: 'me@firma.example',
      To: 'team@firma.example',
    },
    'delta',
  ],
  [
    {
      From: '=?utf-8?Q?Anna_M=C3=BCller?= <anna@kunde.example>',
      Subject: '=?utf-8?Q?R=C3=BCckfrage_Angebot?=',
      Date: 'Fri, 06 Nov 2026 10:00:00 +0100',
      'Message-ID': '<kunde-1@kunde.example>',
    },
    'epsilon',
  ],
  [
    {
      From: 'alerts@tools.example.com',
      Subject: 'PROBLEM: host down',
      Date: 'Sat, 07 Nov 2026 03:00:00 +0100',
      'Message-ID': '<alert-1@tools.example.com>',
    },
    'zeta',
  ],
];

function comparable(rule: Rule): unknown {
  const plain = toRule(rule);
  return {
    ...plain,
    actions: plain.actions.map((action) => ({
      type: action.type,
      value: action.value,
      folder: action.folder
        ? { accountId: action.folder.accountId, path: action.folder.path }
        : undefined,
    })),
  };
}

async function run(): Promise<void> {
  const accounts = await messenger.accounts.list(false);
  const local = accounts.find((account) => account.type === 'local' || account.type === 'none');
  if (!local?.rootFolder) {
    check(
      'local account exists',
      false,
      accounts.map((a) => a.type)
    );
    return;
  }
  const accountId = local.id;

  const inbox = await messenger.folders.create(local.rootFolder.id, 'ThunderuleInbox');
  const target = await messenger.folders.create(local.rootFolder.id, 'ThunderuleTarget');
  for (const [fields, body] of FIXTURES) {
    await messenger.messages.import(mail(fields, body), inbox.id);
  }
  const imported = await messenger.messages.list(inbox.id);
  equal('fixtures imported', imported.messages.length, FIXTURES.length);
  const inboxRef = { accountId, path: inbox.path };
  const targetRef = { accountId, path: target.path };

  // --- capabilities -------------------------------------------------------
  const capabilities = await api.getCapabilities(accountId);
  check('account can have filters', capabilities.canHaveFilters);
  check(
    'capabilities list core fields',
    ['from', 'subject', 'to', 'cc', 'date', 'size', 'tag', 'header'].every(
      (field) => (capabilities.incoming as Record<string, unknown>)[field] !== undefined
    ),
    Object.keys(capabilities.incoming)
  );
  check(
    'from supports contains',
    capabilities.incoming.from?.includes('contains') === true,
    capabilities.incoming.from
  );
  report({ info: 'capabilities', incoming: capabilities.incoming, manual: capabilities.manual });

  // --- create and round-trip ---------------------------------------------
  let list = await api.listRules(accountId);
  equal('filter list starts empty', list.rules.length, 0);

  const newsRule: Rule = {
    ...emptyRule(),
    name: 'News sortieren',
    terms: [{ field: 'from', op: 'contains', value: 'news@example.org' }],
    actions: [{ type: 'move', folder: targetRef }, { type: 'markRead' }],
  };
  list = await api.saveRule(accountId, { rule: newsRule });
  equal('rule created', list.rules.length, 1);
  equal('simple rule round-trips', comparable(list.rules[0]!), comparable(newsRule));
  check('move target resolved', list.rules[0]!.actions[0]!.folder?.missing === false);

  const richRule: Rule = {
    name: 'Alles Mögliche',
    enabled: false,
    match: 'any',
    terms: [
      { field: 'header', header: 'List-Id', op: 'contains', value: 'daily.example.org' },
      { field: 'subject', op: 'beginsWith', value: '[JIRA]' },
      { field: 'date', op: 'before', value: '2026-01-15' },
      { field: 'size', op: 'greaterThan', value: 2048 },
      { field: 'ageInDays', op: 'greaterThan', value: 90 },
      { field: 'priority', op: 'is', value: 'high' },
      { field: 'status', op: 'isNot', value: 'read' },
      { field: 'hasAttachment', op: 'is', value: null },
      { field: 'to', op: 'notContains', value: 'me@firma.example' },
      { field: 'junkStatus', op: 'is', value: 'junk' },
    ],
    actions: [
      { type: 'tag', value: '$label1' },
      { type: 'star' },
      { type: 'priority', value: 'highest' },
      { type: 'copy', folder: targetRef },
      { type: 'junkScore', value: 0 },
      { type: 'forward', value: 'ablage@firma.example' },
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
  list = await api.saveRule(accountId, { rule: richRule, position: 1 });
  equal('second rule appended at position 1', list.rules[1]?.name, richRule.name);
  equal('rich rule round-trips', comparable(list.rules[1]!), comparable(richRule));

  const everything: Rule = {
    ...emptyRule(),
    name: 'Jede Nachricht',
    match: 'everything',
    actions: [{ type: 'markUnread' }],
    triggers: { manual: true, incoming: 'off', archive: false, afterSend: false, periodic: false },
  };
  list = await api.saveRule(accountId, { rule: everything, position: 99 });
  equal('match-everything rule round-trips', comparable(list.rules[2]!), comparable(everything));

  // --- guards -------------------------------------------------------------
  await rejects('duplicate name is refused', 'DUPLICATE_NAME', () =>
    api.saveRule(accountId, { rule: newsRule })
  );
  await rejects('stale target is refused', 'STALE', () =>
    api.setRulesEnabled(accountId, [{ index: 0, name: 'someone else' }], false)
  );
  await rejects('rule without actions is refused', 'NO_ACTIONS', () =>
    api.saveRule(accountId, { rule: { ...newsRule, name: 'x', actions: [] } })
  );
  await rejects('rule without conditions is refused', 'NO_TERMS', () =>
    api.saveRule(accountId, { rule: { ...newsRule, name: 'y', terms: [] } })
  );
  equal('refused saves left no trace', (await api.listRules(accountId)).rules.length, 3);

  // --- update, reorder, toggle -------------------------------------------
  const renamed: Rule = { ...toRule(list.rules[0]!), name: 'News einsortieren' };
  list = await api.saveRule(accountId, { target: targetOf(list.rules[0]!), rule: renamed });
  equal('rule renamed in place', list.rules[0]?.name, 'News einsortieren');

  list = await api.moveRule(accountId, targetOf(list.rules[0]!), 2);
  equal(
    'rule moved to the end',
    list.rules.map((rule) => rule.name),
    ['Alles Mögliche', 'Jede Nachricht', 'News einsortieren']
  );
  list = await api.moveRule(accountId, targetOf(list.rules[2]!), 0);
  equal('rule moved back to the top', list.rules[0]?.name, 'News einsortieren');

  list = await api.setRulesEnabled(
    accountId,
    [targetOf(list.rules[0]!), targetOf(list.rules[1]!)],
    true
  );
  check('rules enabled in bulk', list.rules[0]!.enabled && list.rules[1]!.enabled);
  list = await api.setRulesEnabled(accountId, [targetOf(list.rules[1]!)], false);

  // --- preview ------------------------------------------------------------
  const news = list.rules[0]!;
  let preview = await api.preview({ channel: 'a', accountId, rule: news, folders: [inboxRef] });
  equal('preview: sender match count', preview.matched, 2);
  equal('preview: scanned count', preview.scanned, FIXTURES.length);
  equal(
    'preview: newest first',
    preview.messages.map((message) => message.subject),
    ['[News] Daily digest 2', '[News] Daily digest 1']
  );
  check(
    'preview did not move anything',
    (await messenger.messages.list(inbox.id)).messages.length === 6
  );

  const byHeader: Rule = {
    ...emptyRule(),
    name: 'Liste',
    terms: [{ field: 'header', header: 'List-Id', op: 'contains', value: 'daily.example.org' }],
    actions: [{ type: 'markRead' }],
  };
  preview = await api.preview({ channel: 'a', accountId, rule: byHeader, folders: [inboxRef] });
  equal('preview: custom header (List-Id)', preview.matched, 2);

  const byBody: Rule = {
    ...emptyRule(),
    name: 'Text',
    terms: [{ field: 'body', op: 'contains', value: 'zebrafinch' }],
    actions: [{ type: 'markRead' }],
  };
  preview = await api.preview({ channel: 'a', accountId, rule: byBody, folders: [inboxRef] });
  equal('preview: body text', preview.matched, 1);

  const anyOf: Rule = {
    ...emptyRule(),
    name: 'Oder',
    match: 'any',
    terms: [
      { field: 'subject', op: 'beginsWith', value: '[JIRA]' },
      { field: 'from', op: 'is', value: 'alerts@tools.example.com' },
    ],
    actions: [{ type: 'markRead' }],
  };
  preview = await api.preview({
    channel: 'a',
    accountId,
    rule: anyOf,
    folders: [inboxRef],
    limit: 1,
    collectIds: true,
    watch: ['alerts@tools.example.com'],
  });
  equal('preview: any-of count', preview.matched, 3);
  check('preview: limit truncates the list', preview.truncated && preview.ids?.length === 3);
  equal('preview: watched senders counted', preview.watched, 1);
  check(
    'preview: watched message is always listed',
    preview.messages.some((message) => message.watched)
  );

  const onlyCc: Rule = {
    ...emptyRule(),
    name: 'Nur CC',
    terms: [
      { field: 'to', op: 'notContains', value: 'me@firma.example' },
      { field: 'cc', op: 'contains', value: 'me@firma.example' },
    ],
    actions: [{ type: 'markRead' }],
  };
  preview = await api.preview({ channel: 'a', accountId, rule: onlyCc, folders: [inboxRef] });
  equal('preview: only in CC', preview.matched, 1);

  preview = await api.preview({
    channel: 'a',
    accountId,
    rule: list.rules[2]!,
    folders: [inboxRef],
  });
  equal('preview: match everything', preview.matched, 6);

  // Alternatives are never written as mixed "and"/"or" into one filter:
  // Thunderbird's search and filter engine disagree on such chains.
  await rejects('blocks: one filter with mixed connectives is refused', 'INVALID_TERM', () =>
    api.saveRule(accountId, {
      rule: {
        ...emptyRule(),
        name: 'Blöcke',
        match: 'blocks',
        terms: [
          { field: 'from', op: 'contains', value: 'news@example.org' },
          { field: 'from', op: 'contains', value: 'jira@', startsBlock: true },
        ],
        actions: [{ type: 'markRead' }],
      },
    })
  );

  // Thunderule proposes "ends with @domain" for sender domains, which must
  // not match look-alike domains such as example.org.evil.test.
  for (const [op, value, expected] of [
    ['endsWith', '@example.org', 2],
    ['endsWith', '@tools.example.com', 3],
    ['endsWith', 'example', 1],
    ['contains', 'Example News', 2],
    ['is', 'news@example.org', 2],
  ] as const) {
    preview = await api.preview({
      channel: 'a',
      accountId,
      rule: {
        ...emptyRule(),
        name: 'Domain',
        terms: [{ field: 'from', op, value }],
        actions: [{ type: 'markRead' }],
      },
      folders: [inboxRef],
      limit: 0,
    });
    equal(`preview: sender ${op} "${value}"`, preview.matched, expected);
  }

  const umlaut: Rule = {
    ...emptyRule(),
    name: 'Umlaut',
    terms: [{ field: 'subject', op: 'contains', value: 'Rückfrage' }],
    actions: [{ type: 'markRead' }],
  };
  preview = await api.preview({ channel: 'a', accountId, rule: umlaut, folders: [inboxRef] });
  equal('preview: decoded subject with umlaut', preview.matched, 1);
  equal('preview: decoded author', preview.messages[0]?.author, 'Anna Müller <anna@kunde.example>');

  // --- scan ---------------------------------------------------------------
  const scan = await api.scanFolders({ folders: [inboxRef] });
  equal('scan: total', scan.total, 6);
  equal('scan: top sender', [scan.senders[0]?.count, scan.senders.length], [2, 4]);
  equal('scan: domains', scan.domains.map((domain) => `${domain.domain}=${domain.count}`).sort(), [
    'example.org=2',
    'kunde.example=1',
    'tools.example.com=3',
  ]);
  equal('scan: subject tags', scan.tags.map((tag) => `${tag.tag}=${tag.count}`).sort(), [
    'JIRA=2',
    'News=2',
  ]);
  check(
    'scan: decoded display name',
    scan.senders.some((sender) => sender.name === 'Anna Müller'),
    scan.senders
  );

  // --- explain ------------------------------------------------------------
  const newsMessage = imported.messages.find((message) => message.subject.endsWith('digest 1'))!;
  const full = await messenger.messages.getFull(newsMessage.id);
  await api.saveRule(accountId, { rule: { ...byHeader, name: 'Liste markieren' }, position: 1 });
  const explained = await api.explainMessage({ messageId: newsMessage.id, headers: full.headers });
  equal(
    'explain: matching rules in order',
    explained.matches.map((match) => `${match.name}${match.terminal ? '!' : ''}`),
    // "Alles Mögliche" is disabled but still reported: it matches via "status is not read".
    ['News einsortieren!', 'Liste markieren', 'Alles Mögliche!', 'Jede Nachricht']
  );
  equal(
    'explain: disabled rules are marked',
    explained.matches.map((match) => match.enabled),
    [true, true, false, true]
  );

  // --- logging, run, undo -------------------------------------------------
  equal('logging can be switched on', (await api.setLogging(accountId, true)).logging, true);
  list = await api.listRules(accountId);
  await api.runRules({ accountId, rules: [list.rules[0]!], folders: [inboxRef] });
  const afterRun = await messenger.messages.list(inbox.id);
  const moved = await messenger.messages.list(target.id);
  equal('run: messages left the source folder', afterRun.messages.length, 4);
  equal('run: messages arrived in the target folder', moved.messages.length, 2);
  check(
    'run: mark-read applied',
    moved.messages.every((message) => message.read)
  );

  const log = await api.readLog(accountId);
  report({ info: 'log sample', entries: log.entries.slice(0, 4) });
  check('log: entries were parsed', log.entries.length >= 2, log);
  check(
    'log: move entry names rule and folder',
    log.entries.some(
      (entry) =>
        entry.rule === 'News einsortieren' &&
        entry.action === 'move' &&
        entry.folder?.path === target.path
    ),
    log.entries
  );
  check(
    'log: timestamps parsed',
    log.entries.every((entry) => (entry.time ?? 0) > Date.now() - 3600_000),
    log.entries.map((entry) => entry.rawTime)
  );

  const undone = await api.undoMove({
    from: targetRef,
    to: inboxRef,
    messageIds: ['news-1@example.org', 'news-2@example.org', 'missing@example.org'],
  });
  equal('undo: moved and missing counts', undone, { moved: 2, missing: 1 });
  equal('undo: messages are back', (await messenger.messages.list(inbox.id)).messages.length, 6);

  // A draft that was never saved can be run once.
  await api.runRules({
    accountId,
    rules: [{ ...anyOf, actions: [{ type: 'star' }] }],
    folders: [inboxRef],
  });
  const starred = (await messenger.messages.list(inbox.id)).messages.filter(
    (message) => message.flagged
  );
  equal('run once: unsaved rule applied', starred.length, 3);
  equal('run once: nothing was saved', (await api.listRules(accountId)).rules.length, 4);

  // Undo beyond moves: the dry run reports each match's state, and that state can be put back.
  const withState = await api.preview({
    channel: 'a',
    accountId,
    rule: anyOf,
    folders: [inboxRef],
    limit: 0,
    collectIds: true,
  });
  check(
    'preview: ids carry the state a run may change',
    withState.ids?.length === 3 &&
      withState.ids.every(
        (id) =>
          id.flagged === true &&
          typeof id.read === 'boolean' &&
          Array.isArray(id.tags) &&
          typeof id.priority === 'number'
      ),
    withState.ids
  );
  const flaggedIds = starred.map((message) => message.headerMessageId);
  const restoredState = await api.restoreMessages({
    folder: inboxRef,
    unflag: flaggedIds,
    markRead: [flaggedIds[0]!],
    removeTags: { $label1: flaggedIds },
    priorities: { '4': [flaggedIds[1]!] },
  });
  check('restore state: messages were found', restoredState.restored >= 4, restoredState);
  const afterRestore = (await messenger.messages.list(inbox.id)).messages;
  equal(
    'restore state: stars are gone again',
    afterRestore.filter((message) => message.flagged).length,
    0
  );
  check(
    'restore state: read flag was set back',
    afterRestore.find((message) => message.headerMessageId === flaggedIds[0])?.read === true
  );

  // --- delete, backups, restore ------------------------------------------
  list = await api.listRules(accountId);
  const names = list.rules.map((rule: StoredRule) => rule.name);
  const automatic = await api.listBackups(accountId);
  check(
    'backup: taken automatically before the first write',
    automatic.backups.length === 1,
    automatic
  );

  const manual = await api.createBackup(accountId);
  check('backup: created on demand', typeof manual.name === 'string', manual);

  list = await api.deleteRules(accountId, [targetOf(list.rules[0]!), targetOf(list.rules[2]!)]);
  equal(
    'delete: two rules removed',
    list.rules.map((rule) => rule.name),
    ['Liste markieren', 'Jede Nachricht']
  );

  const restored = await api.restoreBackup(accountId, manual.name!);
  equal(
    'restore: all rules are back in order',
    restored.rules.map((rule) => rule.name),
    names
  );
  equal(
    'restore: content survives',
    comparable(restored.rules[2]!),
    comparable({ ...richRule, enabled: false })
  );
  check(
    'restore: current state was backed up first',
    (await api.listBackups(accountId)).backups.length === 3
  );
  await rejects('restore: unknown backup is refused', 'INVALID_BACKUP', () =>
    api.restoreBackup(accountId, '../../prefs.js')
  );

  // --- the interface itself, inside Thunderbird ---------------------------
  const expectedRows = (await api.listRules(accountId)).rules.length;
  const probe = await new Promise<Record<string, unknown> | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 45_000);
    messenger.runtime.onMessage.addListener((message) => {
      const data = (message as { thunderuleProbe?: Record<string, unknown> }).thunderuleProbe;
      if (data) {
        clearTimeout(timer);
        resolve(data);
      }
    });
    void messenger.tabs.create({ url: messenger.runtime.getURL('ui/index.html#/rules') });
  });
  report({ info: 'ui probe', probe });
  check('ui: page loads inside Thunderbird', probe?.ready === true && probe.fatal === null, probe);
  equal('ui: rule list shows every rule', probe?.ruleRows, expectedRows);
  check(
    'ui: rules are described in sentences',
    Array.isArray(probe?.sentences) &&
      (probe.sentences as string[]).length === expectedRows &&
      (probe.sentences as string[]).every((sentence) => sentence.length > 20),
    probe?.sentences
  );
  check(
    'ui: styles are applied',
    typeof probe?.background === 'string' &&
      !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(probe.background),
    probe?.background
  );
  equal('ui: no content security policy violations', probe?.violations, []);
  equal('ui: cleanup view renders', probe?.cleanup, 'ok');
  equal('ui: selection view renders', probe?.selection, 'ok');
}

async function main(): Promise<void> {
  try {
    await run();
  } catch (error) {
    failed++;
    report({
      name: 'uncaught error',
      ok: false,
      detail: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
    });
  }
  report({ done: true, passed, failed });
}

void main();
