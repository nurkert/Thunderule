/**
 * A stand-in for Thunderbird, for working on the UI in a normal browser
 * (`npm run dev`, then open dist-dev/ui/index.html). It implements the slice
 * of the `messenger` API the UI uses on top of invented mail, including a
 * small matcher so previews, runs and undo behave plausibly.
 *
 * It is never part of the add-on build.
 */
import type {
  Action,
  Capabilities,
  FolderInfo,
  LogEntry,
  PreviewMessage,
  PreviewResult,
  Rule,
  RuleList,
  ScanResult,
  StoredRule,
  Term,
  ThunderuleApi,
} from '../src/shared/model';

interface MockMessage {
  id: number;
  accountId: string;
  path: string;
  date: number;
  author: string;
  to: string[];
  cc: string[];
  subject: string;
  read: boolean;
  flagged: boolean;
  size: number;
  tags: string[];
  messageId: string;
  listId?: string;
}

const DAY = 86_400_000;
const NOW = Date.now();
const ME = 'ich@firma.example';

function folder(accountId: string, path: string, special?: string): MailFolder {
  return {
    id: `${accountId}:/${path}`,
    accountId,
    path,
    name: path.split('/').pop()!,
    specialUse: special ? [special] : [],
    subFolders: [],
  };
}

function tree(accountId: string, paths: [string, string?][]): MailFolder {
  const root: MailFolder = {
    id: `${accountId}://`,
    accountId,
    path: '/',
    name: 'Root',
    isRoot: true,
    subFolders: [],
  };
  const byPath = new Map<string, MailFolder>([['', root]]);
  for (const [path, special] of paths) {
    const node = folder(accountId, path, special);
    byPath.set(path, node);
    const parent =
      byPath.get(path.includes('/', 1) ? path.slice(0, path.lastIndexOf('/')) : '') ?? root;
    parent.subFolders!.push(node);
  }
  return root;
}

const ACCOUNTS: MailAccount[] = [
  {
    id: 'account1',
    name: 'ich@firma.example',
    type: 'imap',
    identities: [{ id: 'id1', email: ME, name: 'Ich' }],
    rootFolder: tree('account1', [
      ['/INBOX', 'inbox'],
      ['/Archiv', 'archives'],
      ['/Kunden'],
      ['/Kunden/Nordhafen'],
      ['/Kunden/Kellermann'],
      ['/Newsletter'],
      ['/Tools'],
      ['/Tools/Jira'],
      ['/Monitoring'],
      ['/Papierkorb', 'trash'],
    ]),
  },
  {
    id: 'account2',
    name: 'Lokale Ordner',
    type: 'local',
    identities: [],
    rootFolder: tree('account2', [['/Ablage'], ['/Vorlagen', 'templates']]),
  },
  { id: 'account3', name: 'Feeds', type: 'rss', identities: [], rootFolder: tree('account3', []) },
];

// --- Invented mail ---------------------------------------------------------

let seed = 7;
function random(): number {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}

const messages: MockMessage[] = [];
let nextId = 1;

function add(
  count: number,
  make: (i: number) => Partial<MockMessage> & { author: string; subject: string }
): void {
  for (let i = 0; i < count; i++) {
    const base = make(i);
    const id = nextId++;
    messages.push({
      id,
      accountId: 'account1',
      path: '/INBOX',
      date: NOW - Math.floor(random() * 240 * DAY),
      to: [ME],
      cc: [],
      read: random() > 0.45,
      flagged: false,
      size: 4000 + Math.floor(random() * 90_000),
      tags: [],
      messageId: `m${id}@mock.example`,
      ...base,
    });
  }
}

add(420, (i) => ({
  author: 'heise online <newsletter@heise.example>',
  subject: `heise+ Newsletter: Die Themen des Tages (${i + 1})`,
  listId: 'heise online Newsletter <daily.heise.example>',
  read: random() > 0.9,
}));
add(260, (i) => ({
  author: 'Jira <jira@tools.firma.example>',
  subject: `[JIRA] (PT-${200 + i}) ${['Finding reopened', 'Comment added', 'Status changed', 'Assigned to you'][i % 4]}`,
  to: i % 3 ? ['team@firma.example'] : [ME],
  cc: i % 3 ? [ME] : [],
}));
add(190, (i) => ({
  author: 'icinga@monitoring.firma.example',
  subject: `${i % 2 ? 'PROBLEM' : 'RECOVERY'}: srv-web0${(i % 4) + 1}/disk is ${i % 2 ? 'CRITICAL' : 'OK'}`,
}));
add(140, (i) => ({
  author: 'oss-security <oss-security@lists.openwall.example>',
  subject: `[oss-security] CVE-2026-${1000 + i}: buffer overflow in example`,
  listId: '<oss-security.lists.openwall.example>',
  to: ['oss-security@lists.openwall.example'],
}));
add(96, (i) => ({
  author: 'LinkedIn <notifications@linkedin.example>',
  subject: `${['Anna', 'Jonas', 'Mira'][i % 3]} hat Ihr Profil angesehen`,
}));
add(48, (i) => ({
  author: '"Petra Lange" <p.lange@nordhafen-logistik.example>',
  subject: `${i % 4 ? 'AW: ' : ''}Pentest Scope Q${(i % 4) + 1}: Rückfrage`,
  read: random() > 0.3,
}));
add(21, (i) => ({
  author: 'Stadtsparkasse <service@sparkasse.example>',
  subject: `Ihr Kontoauszug ${String((i % 12) + 1).padStart(2, '0')}/2026 liegt bereit`,
}));
add(64, (i) => ({
  author: 'DHL Paket <noreply@dhl.example>',
  subject: `Ihr Paket ${1000 + i} kommt heute`,
}));
add(37, (i) => ({
  author: `${['Tom Berger', 'Lea Simon', 'Chris Wolf'][i % 3]} <${['tom', 'lea', 'chris'][i % 3]}@firma.example>`,
  subject: ['Kurze Frage zum Report', 'Urlaubsvertretung KW 34', 'Mittag heute?'][i % 3]!,
}));
messages.sort((a, b) => b.date - a.date);

// --- Rules -----------------------------------------------------------------

const ref = (path: string) => ({
  accountId: 'account1',
  path,
  name: path.split('/').pop()!,
  uri: `imap://mock${path}`,
  missing: false,
});
const triggers = {
  manual: true,
  incoming: 'beforeJunk' as const,
  archive: false,
  afterSend: false,
  periodic: false,
};

const rules: Record<string, Rule[]> = {
  account1: [
    {
      name: 'Thunderule: Schutzliste',
      enabled: true,
      match: 'any',
      terms: [
        { field: 'from', op: 'endsWith', value: '@nordhafen-logistik.example' },
        { field: 'from', op: 'endsWith', value: '@sparkasse.example' },
      ],
      actions: [{ type: 'stop' }],
      triggers,
      lock: null,
    },
    {
      name: 'Jira in Tools einsortieren',
      enabled: true,
      match: 'all',
      terms: [
        { field: 'subject', op: 'contains', value: '[JIRA]' },
        { field: 'to', op: 'notContains', value: ME },
      ],
      actions: [{ type: 'move', folder: ref('/Tools/Jira') }, { type: 'markRead' }],
      triggers,
      lock: null,
    },
    {
      name: 'Monitoring: kritische Alarme',
      enabled: true,
      match: 'all',
      terms: [
        { field: 'from', op: 'is', value: 'icinga@monitoring.firma.example' },
        { field: 'subject', op: 'contains', value: 'CRITICAL' },
      ],
      actions: [
        { type: 'star' },
        { type: 'priority', value: 'highest' },
        { type: 'tag', value: '$label1' },
        { type: 'stop' },
      ],
      triggers,
      lock: null,
    },
    {
      name: 'Projekt Falke',
      enabled: true,
      match: 'all',
      terms: [{ field: 'subject', op: 'contains', value: 'Projekt Falke' }],
      actions: [{ type: 'move', folder: { ...ref('/Kunden/Falke'), missing: true } }],
      triggers,
      lock: null,
    },
    {
      name: 'Alte Newsletter weg',
      enabled: false,
      match: 'all',
      terms: [
        { field: 'header', header: 'List-Id', op: 'contains', value: 'daily.heise.example' },
        { field: 'ageInDays', op: 'greaterThan', value: 90 },
      ],
      actions: [{ type: 'delete' }],
      triggers: { ...triggers, incoming: 'off' },
      lock: null,
    },
    {
      name: 'Konferenz SecCon',
      enabled: true,
      match: 'any',
      terms: [
        { field: 'subject', op: 'contains', value: 'SecCon' },
        { field: 'from', op: 'endsWith', value: '@seccon.example' },
      ],
      actions: [{ type: 'move', folder: ref('/Archiv') }],
      triggers,
      lock: null,
    },
    {
      name: 'Von Hand gepflegt (gruppiert)',
      enabled: true,
      match: 'all',
      terms: [],
      actions: [{ type: 'markRead' }],
      triggers,
      lock: 'grouping',
    },
  ],
  account2: [],
};

const logging: Record<string, boolean> = { account1: true, account2: false };
const backups: Record<string, { name: string; size: number; created: number }[]> = {
  account1: [
    { name: 'msgFilterRules-20261219T081200123.dat', size: 2140, created: NOW - 3 * 3600_000 },
    { name: 'msgFilterRules-20261217T160501882.dat', size: 1980, created: NOW - 2 * DAY },
  ],
};

function stored(accountId: string): RuleList {
  return {
    accountId,
    logging: logging[accountId] ?? false,
    rules: (rules[accountId] ?? []).map((rule, index): StoredRule => ({
      ...structuredClone(rule),
      accountId,
      index,
      temporary: false,
      lock: rule.lock ?? null,
    })),
  };
}

function fail(code: string): never {
  throw new Error(code);
}

// --- Matching --------------------------------------------------------------

function addressOf(text: string): string {
  return (/<([^<>]+)>/.exec(text)?.[1] ?? text).toLowerCase();
}

function textMatch(haystacks: string[], op: Term['op'], value: string): boolean {
  const needle = value.toLowerCase();
  const any = (test: (text: string) => boolean): boolean =>
    haystacks.some((text) => test(text.toLowerCase()));
  switch (op) {
    case 'contains':
      return any((text) => text.includes(needle));
    case 'notContains':
      return !any((text) => text.includes(needle));
    case 'is':
      return any((text) => text === needle);
    case 'isNot':
      return !any((text) => text === needle);
    case 'beginsWith':
      return any((text) => text.startsWith(needle));
    case 'endsWith':
      return any((text) => text.endsWith(needle));
    default:
      return false;
  }
}

function addressForms(values: string[]): string[] {
  return values.flatMap((value) => [
    addressOf(value),
    value
      .replace(/<[^<>]*>/, '')
      .replace(/"/g, '')
      .trim(),
  ]);
}

function matchTerm(message: MockMessage, term: Term): boolean {
  const value = term.value;
  switch (term.field) {
    case 'from':
      return textMatch(addressForms([message.author]), term.op, String(value));
    case 'to':
      return textMatch(addressForms(message.to), term.op, String(value));
    case 'cc':
      return textMatch(addressForms(message.cc), term.op, String(value));
    case 'toOrCc':
    case 'allAddresses':
      return textMatch(addressForms([...message.to, ...message.cc]), term.op, String(value));
    case 'subject':
      return textMatch([message.subject], term.op, String(value));
    case 'header':
      return (
        term.header?.toLowerCase() === 'list-id' &&
        textMatch([message.listId ?? ''], term.op, String(value))
      );
    case 'ageInDays': {
      const age = (NOW - message.date) / DAY;
      return term.op === 'greaterThan'
        ? age > Number(value)
        : term.op === 'lessThan'
          ? age < Number(value)
          : Math.floor(age) === Number(value);
    }
    case 'size':
      return term.op === 'greaterThan'
        ? message.size / 1024 > Number(value)
        : message.size / 1024 < Number(value);
    case 'status':
      return (
        (value === 'read' ? message.read : value === 'starred' ? message.flagged : false) ===
        (term.op === 'is')
      );
    default:
      return false;
  }
}

function matches(message: MockMessage, rule: Rule): boolean {
  if (rule.match === 'everything') {
    return true;
  }
  if (!rule.terms.length) {
    return false;
  }
  return rule.match === 'any'
    ? rule.terms.some((term) => matchTerm(message, term))
    : rule.terms.every((term) => matchTerm(message, term));
}

function folderInfo(accountId: string, path: string): FolderInfo {
  return { accountId, path, name: path.split('/').pop()! };
}

function inFolders(folders: { accountId: string; path: string }[]): MockMessage[] {
  return messages.filter((message) =>
    folders.some((f) => f.accountId === message.accountId && f.path === message.path)
  );
}

function toPreview(message: MockMessage, watched: boolean): PreviewMessage {
  return {
    id: message.id,
    date: message.date,
    author: message.author,
    subject: message.subject,
    read: message.read,
    flagged: message.flagged,
    size: message.size,
    tags: message.tags,
    headerMessageId: message.messageId,
    folder: folderInfo(message.accountId, message.path),
    watched,
  };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const log: LogEntry[] = [];

function logHit(rule: Rule, message: MockMessage, action: Action): void {
  log.unshift({
    time: Date.now(),
    rawTime: new Date().toLocaleString(),
    rule: rule.name,
    author: message.author,
    subject: message.subject,
    messageDate: new Date(message.date).toLocaleString(),
    action: action.type,
    detail: '',
    messageId: message.messageId,
    folder: action.folder,
  });
}

// Some history, so the log and the hit counts are not empty.
for (const message of messages.filter((m) => m.subject.includes('[JIRA]')).slice(0, 60)) {
  const rule = rules.account1![1]!;
  log.push({
    time: message.date + 60_000,
    rawTime: new Date(message.date).toLocaleString(),
    rule: rule.name,
    author: message.author,
    subject: message.subject,
    messageDate: new Date(message.date).toLocaleString(),
    action: 'move',
    detail: '',
    messageId: message.messageId,
    folder: ref('/Tools/Jira'),
  });
}

const OPS_TEXT = ['contains', 'notContains', 'is', 'isNot', 'beginsWith', 'endsWith'] as const;
const OPS_ADDR = [...OPS_TEXT, 'inAddressBook', 'notInAddressBook'] as const;

function capabilities(accountId: string): Capabilities {
  const account = ACCOUNTS.find((a) => a.id === accountId);
  const fields = {
    subject: [...OPS_TEXT],
    from: [...OPS_ADDR],
    to: [...OPS_ADDR],
    cc: [...OPS_ADDR],
    toOrCc: [...OPS_ADDR],
    allAddresses: [...OPS_ADDR],
    body: ['contains', 'notContains', 'is', 'isNot'],
    date: ['is', 'isNot', 'before', 'after'],
    ageInDays: ['is', 'greaterThan', 'lessThan'],
    size: ['is', 'greaterThan', 'lessThan'],
    priority: ['is', 'isNot', 'higherThan', 'lowerThan'],
    status: ['is', 'isNot'],
    tag: ['contains', 'notContains', 'is', 'isNot', 'isEmpty', 'isNotEmpty'],
    header: [...OPS_TEXT],
  } as Capabilities['incoming'];
  return {
    accountId,
    canHaveFilters: account?.type !== 'rss',
    serverType: account?.type ?? 'imap',
    isNews: false,
    periodicMinutes: 10,
    incoming: fields,
    manual: { ...fields, hasAttachment: ['is', 'isNot'], junkStatus: ['is', 'isNot'] },
    customHeaders: ['List-Id'],
    addressBooks: [{ uri: 'jsaddrbook://abook.sqlite', name: 'Persönliches Adressbuch' }],
    customTerms: [],
    customActions: [],
    templates: [
      {
        uri: 'imap://mock/Vorlagen?messageId=t1@mock.example&subject=Abwesenheit',
        subject: 'Abwesenheit',
      },
    ],
  };
}

const progressListeners = new Set<
  (progress: { channel: string; kind: 'preview' | 'scan'; done: number; total: number }) => void
>();

const thunderule: ThunderuleApi = {
  async getCapabilities(accountId) {
    return capabilities(accountId);
  },
  async listRules(accountId) {
    return stored(accountId);
  },
  async saveRule(accountId, { target, rule, position = 0 }) {
    const list = (rules[accountId] ??= []);
    if (list.some((other, i) => other.name === rule.name && i !== target?.index)) {
      fail('DUPLICATE_NAME');
    }
    if (target) {
      if (list[target.index]?.name !== target.name) {
        fail('STALE');
      }
      list[target.index] = structuredClone(rule);
    } else {
      list.splice(Math.min(position, list.length), 0, structuredClone(rule));
    }
    return stored(accountId);
  },
  async deleteRules(accountId, targets) {
    const names = new Set(targets.map((target) => target.name));
    rules[accountId] = (rules[accountId] ?? []).filter((rule) => !names.has(rule.name));
    return stored(accountId);
  },
  async setRulesEnabled(accountId, targets, enabled) {
    for (const target of targets) {
      const rule = rules[accountId]?.[target.index];
      if (rule?.name === target.name) {
        rule.enabled = enabled;
      }
    }
    return stored(accountId);
  },
  async moveRule(accountId, target, toIndex) {
    const list = rules[accountId] ?? [];
    const [rule] = list.splice(target.index, 1);
    if (rule) {
      list.splice(toIndex, 0, rule);
    }
    return stored(accountId);
  },
  async preview(request) {
    await wait(120 + random() * 250);
    const pool = inFolders(request.folders);
    const watch = request.watch ?? [];
    const hits = pool.filter((message) => matches(message, request.rule));
    const limit = request.limit ?? 200;
    const isWatched = (message: MockMessage): boolean =>
      watch.some((entry) => message.author.toLowerCase().includes(entry));
    const result: PreviewResult = {
      channel: request.channel,
      cancelled: false,
      scanned: pool.length,
      matched: hits.length,
      watched: hits.filter(isWatched).length,
      messages: hits.slice(0, limit).map((message) => toPreview(message, isWatched(message))),
      truncated: hits.length > limit,
      warnings: request.rule.terms.some((term) => term.field === 'body')
        ? request.folders.map((f) => ({
            code: 'bodyNeedsOffline' as const,
            folder: folderInfo(f.accountId, f.path),
          }))
        : [],
      folders: request.folders.map((f) => ({
        folder: folderInfo(f.accountId, f.path),
        total: inFolders([f]).length,
        matched: hits.filter((m) => m.path === f.path).length,
      })),
    };
    if (request.collectIds) {
      result.ids = hits.map((m) => ({
        id: m.messageId,
        folder: m.path,
        accountId: m.accountId,
        read: m.read,
        flagged: m.flagged,
        tags: m.tags,
        priority: 0,
      }));
    }
    return result;
  },
  async cancelPreview() {},
  async runRules(request) {
    await wait(400);
    for (const message of inFolders(request.folders)) {
      for (const rule of request.rules) {
        if (!matches(message, rule)) {
          continue;
        }
        let stop = false;
        for (const action of rule.actions) {
          logHit(rule, message, action);
          if (action.type === 'move' && action.folder) {
            message.accountId = action.folder.accountId;
            message.path = action.folder.path;
            stop = true;
          } else if (action.type === 'delete') {
            message.path = '/Papierkorb';
            stop = true;
          } else if (action.type === 'markRead') {
            message.read = true;
          } else if (action.type === 'star') {
            message.flagged = true;
          } else if (action.type === 'markUnread') {
            message.read = false;
          } else if (action.type === 'tag' && action.value) {
            message.tags = [...new Set([...message.tags, String(action.value)])];
          } else if (action.type === 'stop') {
            stop = true;
          }
        }
        if (stop) {
          break;
        }
      }
    }
    return { folders: request.folders.map((f) => folderInfo(f.accountId, f.path)) };
  },
  async restoreMessages(request) {
    const inFolder = (id: string): MockMessage | undefined =>
      messages.find((m) => m.messageId === id && m.path === request.folder.path);
    let restored = 0;
    const apply = (ids: string[] | undefined, change: (message: MockMessage) => void): void => {
      for (const id of ids ?? []) {
        const message = inFolder(id);
        if (message) {
          change(message);
          restored++;
        }
      }
    };
    apply(request.markUnread, (m) => (m.read = false));
    apply(request.markRead, (m) => (m.read = true));
    apply(request.unflag, (m) => (m.flagged = false));
    for (const [tag, ids] of Object.entries(request.removeTags ?? {})) {
      apply(ids, (m) => (m.tags = m.tags.filter((other) => other !== tag)));
    }
    return { restored };
  },
  async undoMove(request) {
    let moved = 0;
    for (const id of request.messageIds) {
      const message = messages.find((m) => m.messageId === id && m.path === request.from.path);
      if (message) {
        message.path = request.to.path;
        message.accountId = request.to.accountId;
        moved++;
      }
    }
    return { moved, missing: request.messageIds.length - moved };
  },
  async explainMessage(request) {
    const message = messages.find((m) => m.id === request.messageId);
    if (!message) {
      fail('NO_MESSAGE');
    }
    return {
      accountId: message.accountId,
      matches: (rules[message.accountId] ?? [])
        .map((rule, index) => ({ rule, index }))
        .filter(({ rule }) => matches(message, rule))
        .map(({ rule, index }) => ({
          index,
          name: rule.name,
          enabled: rule.enabled,
          terminal: rule.actions.some((a) => ['move', 'delete', 'stop'].includes(a.type)),
          error: null,
        })),
    };
  },
  async scanFolders(request) {
    const pool = inFolders(request.folders);
    const channel = request.channel ?? 'scan';
    for (let done = 0; done < pool.length; done += 400) {
      for (const listener of progressListeners) {
        listener({ channel, kind: 'scan', done, total: pool.length });
      }
      await wait(90);
    }
    const senders = new Map<string, ScanResult['senders'][number]>();
    const tagStats = new Map<string, ScanResult['tags'][number]>();
    for (const message of pool) {
      const address = addressOf(message.author);
      const sender = senders.get(address) ?? {
        address,
        name: message.author
          .replace(/<[^<>]*>/, '')
          .replace(/"/g, '')
          .trim(),
        count: 0,
        unread: 0,
        oldest: message.date,
        newest: message.date,
        size: 0,
        known: address.endsWith('@firma.example') || address.includes('nordhafen'),
      };
      sender.count++;
      sender.unread += message.read ? 0 : 1;
      sender.oldest = Math.min(sender.oldest, message.date);
      sender.newest = Math.max(sender.newest, message.date);
      sender.size += message.size;
      senders.set(address, sender);
      const tag = /^\s*(?:(?:re|aw)\s*:\s*)*\[([^\]]+)\]/i.exec(message.subject)?.[1];
      if (tag) {
        const entry = tagStats.get(tag) ?? {
          tag,
          count: 0,
          unread: 0,
          oldest: message.date,
          newest: message.date,
        };
        entry.count++;
        entry.unread += message.read ? 0 : 1;
        entry.oldest = Math.min(entry.oldest, message.date);
        entry.newest = Math.max(entry.newest, message.date);
        tagStats.set(tag, entry);
      }
    }
    const domains = new Map<string, ScanResult['domains'][number]>();
    for (const sender of senders.values()) {
      const domain = sender.address.split('@')[1] ?? '';
      const entry = domains.get(domain) ?? {
        domain,
        count: 0,
        unread: 0,
        senders: 0,
        oldest: sender.oldest,
        newest: sender.newest,
      };
      entry.count += sender.count;
      entry.unread += sender.unread;
      entry.senders++;
      entry.oldest = Math.min(entry.oldest, sender.oldest);
      entry.newest = Math.max(entry.newest, sender.newest);
      domains.set(domain, entry);
    }
    const byCount = (a: { count: number }, b: { count: number }): number => b.count - a.count;
    return {
      total: pool.length,
      unread: pool.filter((m) => !m.read).length,
      senderCount: senders.size,
      senders: [...senders.values()].sort(byCount),
      domains: [...domains.values()].sort(byCount),
      tags: [...tagStats.values()].sort(byCount),
      folders: request.folders.map((f) => ({
        folder: folderInfo(f.accountId, f.path),
        total: inFolders([f]).length,
      })),
    };
  },
  async setLogging(accountId, enabled) {
    logging[accountId] = enabled;
    return { logging: enabled };
  },
  async readLog(accountId, options) {
    const since = options?.since ?? 0;
    return {
      logging: logging[accountId] ?? false,
      entries:
        accountId === 'account1'
          ? log.filter((entry) => (entry.time ?? 0) >= since).slice(0, options?.limit ?? 2000)
          : [],
    };
  },
  async clearLog() {
    log.length = 0;
  },
  async createBackup(accountId) {
    const name = `msgFilterRules-${new Date().toISOString().replace(/[-:.]/g, '').replace(/Z$/, '')}.dat`;
    (backups[accountId] ??= []).unshift({ name, size: 2200, created: Date.now() });
    return { name };
  },
  async listBackups(accountId) {
    return {
      directory: `/home/ich/.thunderbird/profil/thunderule-backups/${accountId}`,
      backups: backups[accountId] ?? [],
    };
  },
  async restoreBackup(accountId) {
    return stored(accountId);
  },
  onProgress: {
    addListener: (listener) => progressListeners.add(listener),
    removeListener: (listener) => progressListeners.delete(listener),
  },
};

// --- WebExtension API ------------------------------------------------------

function header(message: MockMessage): MessageHeader {
  return {
    id: message.id,
    date: new Date(message.date),
    author: message.author,
    recipients: message.to,
    ccList: message.cc,
    bccList: [],
    subject: message.subject,
    read: message.read,
    flagged: message.flagged,
    junk: false,
    size: message.size,
    tags: message.tags,
    headerMessageId: message.messageId,
  };
}

const lists = new Map<string, MockMessage[]>();
const PAGE = 100;

function page(id: string): MessageList {
  const rest = lists.get(id) ?? [];
  const now = rest.splice(0, PAGE);
  if (!rest.length) {
    lists.delete(id);
  }
  return { id: rest.length ? id : null, messages: now.map(header) };
}

const memory: Record<string, unknown> = JSON.parse(
  sessionStorage.getItem('thunderule-mock') ?? '{}'
);
const params = new URLSearchParams(location.search);
if (params.has('fresh')) {
  for (const key of Object.keys(memory)) {
    delete memory[key];
  }
}

function storageArea(): StorageArea {
  return {
    async get(keys) {
      if (keys == null) {
        return { ...memory };
      }
      const wanted =
        typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      return Object.fromEntries(
        wanted.filter((key) => key in memory).map((key) => [key, memory[key]])
      );
    },
    async set(items) {
      Object.assign(memory, items);
      sessionStorage.setItem('thunderule-mock', JSON.stringify(memory));
    },
    async remove(keys) {
      for (const key of [keys].flat()) {
        delete memory[key];
      }
    },
  };
}

const noopEvent = { addListener() {}, removeListener() {} };

// A selection handed over from "Thunderbird", to show the selection view filled.
if (params.has('selection')) {
  memory.pendingSelection = {
    ids: messages
      .filter((m) => m.subject.includes('[JIRA]'))
      .slice(0, 3)
      .map((m) => m.id),
    folder: { accountId: 'account1', path: '/INBOX' },
    at: Date.now(),
  };
}

(globalThis as unknown as { messenger: unknown }).messenger = {
  thunderule,
  accounts: {
    list: async () => structuredClone(ACCOUNTS),
    get: async (id: string) => structuredClone(ACCOUNTS.find((a) => a.id === id) ?? null),
  },
  folders: {
    async create(parentId: string, name: string) {
      const find = (node: MailFolder): MailFolder | undefined =>
        node.id === parentId
          ? node
          : (node.subFolders ?? []).map(find).find((found) => found !== undefined);
      const parent = ACCOUNTS.map((account) => account.rootFolder)
        .filter((root): root is MailFolder => !!root)
        .map(find)
        .find((found) => found !== undefined);
      if (!parent) {
        throw new Error('FOLDER_MISSING');
      }
      const created = folder(
        parent.accountId,
        parent.isRoot ? `/${name}` : `${parent.path}/${name}`
      );
      (parent.subFolders ??= []).push(created);
      return created;
    },
  },
  messages: {
    async list(folderId: string) {
      const [accountId, path] = folderId.split(':/') as [string, string];
      const id = `list${Math.random()}`;
      lists.set(
        id,
        messages.filter((m) => m.accountId === accountId && m.path === path)
      );
      await wait(60);
      return page(id);
    },
    async continueList(id: string) {
      await wait(20);
      return page(id);
    },
    async abortList(id: string) {
      lists.delete(id);
    },
    async get(id: number) {
      return header(messages.find((m) => m.id === id)!);
    },
    async getFull(id: number) {
      const message = messages.find((m) => m.id === id)!;
      return {
        headers: {
          from: [message.author],
          subject: [message.subject],
          ...(message.listId ? { 'list-id': [message.listId] } : {}),
        },
      };
    },
    tags: {
      list: async () => [
        { key: '$label1', tag: 'Wichtig', color: '#ff0000', ordinal: '' },
        { key: '$label2', tag: 'Arbeit', color: '#ff9900', ordinal: '' },
        { key: 'kunde', tag: 'Kunde', color: '#009900', ordinal: '' },
      ],
    },
  },
  messageDisplay: { open: async () => ({}) },
  mailTabs: { getSelectedMessages: async () => ({ id: null, messages: [] }) },
  tabs: {
    create: async () => ({}),
    query: async () => [],
    update: async () => ({}),
    getCurrent: async () => undefined,
  },
  storage: {
    local: storageArea(),
    session: storageArea(),
    managed: storageArea(),
    onChanged: noopEvent,
  },
  runtime: {
    getURL: (path: string) => path,
    getManifest: () => ({ version: 'dev', name: 'Thunderule' }),
  },
  i18n: {
    getUILanguage: () => params.get('lang') ?? 'de',
    getMessage: (name: string) => name,
  },
};
