/**
 * "What do these messages have in common?"
 *
 * Given a handful of selected messages, proposes conditions that describe
 * them: same sender, same sender domain, same mailing list, a shared subject
 * tag or phrase, a shared recipient alias, "I am only in CC". Each proposal
 * carries how many of the selected messages it covers, so the user can
 * confirm them one by one.
 */
import type { Term } from './model';

export interface SampleMessage {
  id: number;
  author: string;
  recipients: string[];
  ccList: string[];
  subject: string;
  /** Lower-cased header names mapped to their raw values, when known. */
  headers?: Record<string, string[]>;
}

export type CandidateKind =
  | 'list'
  | 'sender'
  | 'subjectTag'
  | 'subjectPrefix'
  | 'domain'
  | 'subjectPhrase'
  | 'recipient'
  | 'onlyCc'
  | 'directToMe';

export interface Candidate {
  /** Stable identity, "kind:value". */
  key: string;
  kind: CandidateKind;
  /** The raw thing that is shared: an address, a domain, a tag, a phrase. */
  value: string;
  /** Extra display text, such as a mailing list's name. */
  label?: string;
  terms: Term[];
  /** Ids of the selected messages this candidate matches. */
  covers: number[];
  /** Candidates with the same group describe the same thing at different widths. */
  group?: string;
  /** Matches far more than the selection suggests (e.g. a free-mail domain). */
  broad?: boolean;
}

/** Narrow before wide: confirming the first proposals should rarely over-match. */
const SPECIFICITY: CandidateKind[] = [
  'list',
  'sender',
  'subjectTag',
  'subjectPrefix',
  'domain',
  'subjectPhrase',
  'recipient',
  'onlyCc',
  'directToMe',
];

/** Domains shared by millions of unrelated senders. */
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.de',
  'hotmail.com',
  'hotmail.de',
  'live.com',
  'live.de',
  'yahoo.com',
  'yahoo.de',
  'icloud.com',
  'me.com',
  'gmx.de',
  'gmx.net',
  'gmx.at',
  'gmx.ch',
  'web.de',
  't-online.de',
  'freenet.de',
  'posteo.de',
  'mailbox.org',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'mail.de',
]);

const STOP_WORDS = new Set(
  (
    'aber alle allen als also auch auf aus bei bin bis bitte dann dass dein deine dem den der des die dies ' +
    'diese dieser doch durch eine einem einen einer eines euch für hallo hat hier ihr ihre immer ist jetzt ' +
    'kann kein keine mehr mein meine mit nach neue neuer nicht noch nur oder sehr sich sie sind über und ' +
    'uns unser unsere unter vom von vor war was wenn wie wir wird wurde zum zur zwei ' +
    'about after again all and any are been before but can for from have has her here his how into its ' +
    'just more new not now our out over she that the their them then there these they this was were what ' +
    'when which who will with you your'
  ).split(' ')
);

const REPLY_PREFIX = /^\s*((re|aw|fw|fwd|wg|sv|antw|antwort)\s*(\[\d+\])?\s*:\s*)+/i;

export function extractAddress(text: string): string {
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/.exec(text);
  if (bracketed) {
    return bracketed[1]!.toLowerCase();
  }
  const bare = /[^\s<>",;:()]+@[^\s<>",;:()]+/.exec(text);
  return bare ? bare[0].toLowerCase() : '';
}

export function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1);
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gv', 'or', 'edu', 'gov']);

/**
 * The label of a domain that names its owner: "example" for
 * mail.example.org as well as for shop.example.co.uk.
 */
export function organisationLabel(domain: string): string {
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  if (labels.length < 2) {
    return labels[0] ?? '';
  }
  const last = labels[labels.length - 1]!;
  const second = labels[labels.length - 2]!;
  const twoPartSuffix = labels.length >= 3 && last.length === 2 && SECOND_LEVEL.has(second);
  return twoPartSuffix ? labels[labels.length - 3]! : second;
}

/** Extracts the identifier of a List-Id header: `Some list <id.example.org>` gives `id.example.org`. */
export function parseListId(raw: string): { id: string; name: string } | null {
  const match = /<([^<>]+)>/.exec(raw);
  const id = (match ? match[1]! : raw).trim();
  if (!id || /[\s<>]/.test(id)) {
    return null;
  }
  const name = match
    ? raw
        .slice(0, match.index)
        .trim()
        .replace(/^"(.*)"$/, '$1')
    : '';
  return { id, name };
}

export function stripReplyPrefix(subject: string): string {
  return subject.replace(REPLY_PREFIX, '').trim();
}

function subjectTag(subject: string): string | null {
  const match = /^\s*\[([^\]]{2,40})\]/.exec(stripReplyPrefix(subject));
  return match ? match[1]!.trim() : null;
}

/** A shouted leading keyword such as "PROBLEM:" or "RECOVERY - ". */
function subjectPrefix(subject: string): string | null {
  const match = /^([A-ZÄÖÜ][A-ZÄÖÜ0-9_]{2,24})(:| - )/.exec(stripReplyPrefix(subject));
  if (!match) {
    return null;
  }
  return match[2] === ':' ? `${match[1]!}:` : `${match[1]!} -`;
}

function words(subject: string): string[] {
  return stripReplyPrefix(subject)
    .replace(/^\s*\[[^\]]*\]/, ' ')
    .split(/[\s"'„“”()<>|,;!?]+/)
    .map((word) => word.replace(/^[.:\-–—#]+|[.:\-–—]+$/g, ''))
    .filter(Boolean);
}

function isSignificant(word: string): boolean {
  return (
    word.length >= 4 && !/^\d+([.,:/-]\d+)*$/.test(word) && !STOP_WORDS.has(word.toLowerCase())
  );
}

/**
 * Longest runs of consecutive words that every subject contains. Runs made
 * only of filler words or numbers are dropped.
 */
export function commonPhrases(subjects: string[], limit = 2): string[] {
  const lists = subjects.map(words);
  const first = lists[0];
  if (!first || lists.length < 2) {
    return [];
  }
  const lowered = lists.map((list) => ` ${list.join(' ').toLowerCase()} `);
  const found: string[] = [];
  for (let length = Math.min(first.length, 6); length >= 1 && found.length < limit; length--) {
    for (let start = 0; start + length <= first.length; start++) {
      const run = first.slice(start, start + length);
      if (!run.some(isSignificant)) {
        continue;
      }
      const phrase = run.join(' ');
      const needle = ` ${phrase.toLowerCase()} `;
      if (!lowered.every((text) => text.includes(needle))) {
        continue;
      }
      const lower = phrase.toLowerCase();
      if (found.some((other) => other.toLowerCase().includes(lower))) {
        continue;
      }
      found.push(phrase);
      if (found.length >= limit) {
        break;
      }
    }
  }
  return found;
}

function addressesOf(values: string[]): string[] {
  return values.map(extractAddress).filter(Boolean);
}

interface Bucket {
  value: string;
  label?: string;
  covers: number[];
}

function bucket(
  map: Map<string, Bucket>,
  key: string,
  value: string,
  id: number,
  label?: string
): void {
  let entry = map.get(key);
  if (!entry) {
    entry = { value, label, covers: [] };
    map.set(key, entry);
  }
  if (!entry.covers.includes(id)) {
    entry.covers.push(id);
  }
}

export interface AnalyzeOptions {
  /** The user's own addresses, lower-cased. */
  ownAddresses?: string[];
  /**
   * Smallest share of the selection a proposal must cover to be listed.
   * With a single message everything is listed.
   */
  minShare?: number;
}

export function findCommonalities(
  messages: SampleMessage[],
  options: AnalyzeOptions = {}
): Candidate[] {
  if (!messages.length) {
    return [];
  }
  const own = new Set((options.ownAddresses ?? []).map((address) => address.toLowerCase()));
  const total = messages.length;
  const threshold = total === 1 ? 1 : Math.max(2, Math.ceil(total * (options.minShare ?? 0.5)));

  const senders = new Map<string, Bucket>();
  const domains = new Map<string, Bucket>();
  const lists = new Map<string, Bucket>();
  const tags = new Map<string, Bucket>();
  const prefixes = new Map<string, Bucket>();
  const recipients = new Map<string, Bucket>();
  const onlyCc: number[] = [];
  const direct: number[] = [];

  for (const message of messages) {
    const sender = extractAddress(message.author);
    if (sender) {
      bucket(senders, sender, sender, message.id);
      const domain = domainOf(sender);
      if (domain) {
        bucket(domains, domain, domain, message.id);
      }
    }

    const listHeader = message.headers?.['list-id']?.[0];
    const list = listHeader ? parseListId(listHeader) : null;
    if (list) {
      bucket(lists, list.id.toLowerCase(), list.id, message.id, list.name);
    }

    const tag = subjectTag(message.subject);
    if (tag) {
      bucket(tags, tag.toLowerCase(), tag, message.id);
    }
    const prefix = subjectPrefix(message.subject);
    if (prefix) {
      bucket(prefixes, prefix, prefix, message.id);
    }

    const to = addressesOf(message.recipients);
    const cc = addressesOf(message.ccList);
    for (const address of new Set([...to, ...cc])) {
      if (!own.has(address)) {
        bucket(recipients, address, address, message.id);
      }
    }
    if (own.size) {
      const inTo = to.some((address) => own.has(address));
      const inCc = cc.some((address) => own.has(address));
      if (inCc && !inTo) {
        onlyCc.push(message.id);
      } else if (inTo) {
        direct.push(message.id);
      }
    }
  }

  const candidates: Candidate[] = [];
  const push = (candidate: Candidate): void => {
    if (candidate.covers.length >= threshold) {
      candidates.push(candidate);
    }
  };

  for (const { value, label, covers } of lists.values()) {
    push({
      key: `list:${value.toLowerCase()}`,
      kind: 'list',
      value,
      label,
      covers,
      terms: [{ field: 'header', header: 'List-Id', op: 'contains', value }],
    });
  }
  for (const { value, covers } of senders.values()) {
    push({
      key: `sender:${value}`,
      kind: 'sender',
      value,
      covers,
      group: domainOf(value),
      terms: [{ field: 'from', op: 'is', value }],
    });
  }
  for (const { value, covers } of domains.values()) {
    push({
      key: `domain:${value}`,
      kind: 'domain',
      value,
      covers,
      group: value,
      // A free-mail domain says nothing about who is writing.
      broad: FREE_MAIL.has(value),
      terms: [{ field: 'from', op: 'endsWith', value: `@${value}` }],
    });
  }
  for (const { value, covers } of tags.values()) {
    push({
      key: `subjectTag:${value.toLowerCase()}`,
      kind: 'subjectTag',
      value: `[${value}]`,
      covers,
      terms: [{ field: 'subject', op: 'contains', value: `[${value}]` }],
    });
  }
  for (const { value, covers } of prefixes.values()) {
    push({
      key: `subjectPrefix:${value}`,
      kind: 'subjectPrefix',
      value,
      covers,
      terms: [{ field: 'subject', op: 'beginsWith', value }],
    });
  }
  if (total > 1) {
    for (const phrase of commonPhrases(messages.map((message) => message.subject))) {
      candidates.push({
        key: `subjectPhrase:${phrase.toLowerCase()}`,
        kind: 'subjectPhrase',
        value: phrase,
        covers: messages.map((message) => message.id),
        terms: [{ field: 'subject', op: 'contains', value: phrase }],
      });
    }
  }
  for (const { value, covers } of recipients.values()) {
    // With one message every recipient would be listed; that is noise.
    if (total > 1 || own.size) {
      push({
        key: `recipient:${value}`,
        kind: 'recipient',
        value,
        covers,
        terms: [{ field: 'toOrCc', op: 'contains', value }],
      });
    }
  }
  const ownList = [...own];
  if (ownList.length === 1) {
    const me = ownList[0]!;
    push({
      key: 'onlyCc:me',
      kind: 'onlyCc',
      value: me,
      covers: onlyCc,
      terms: [
        { field: 'cc', op: 'contains', value: me },
        { field: 'to', op: 'notContains', value: me },
      ],
    });
    // "Directly to me" describes most mail; only offer it when it is not the whole selection's default.
    if (direct.length === total && total > 1) {
      candidates.push({
        key: 'directToMe:me',
        kind: 'directToMe',
        value: me,
        covers: direct,
        broad: true,
        terms: [{ field: 'to', op: 'contains', value: me }],
      });
    }
  }

  return candidates.sort(
    (a, b) =>
      Number(!!a.broad) - Number(!!b.broad) ||
      b.covers.length - a.covers.length ||
      SPECIFICITY.indexOf(a.kind) - SPECIFICITY.indexOf(b.kind) ||
      a.value.localeCompare(b.value)
  );
}

/**
 * Suggests how confirmed candidates combine. Two candidates of the same kind
 * that cover different messages (two senders) only make sense as "any of".
 */
export function suggestMatchMode(confirmed: Candidate[], total: number): 'all' | 'any' {
  if (confirmed.length < 2) {
    return 'all';
  }
  return confirmed.every((candidate) => candidate.covers.length === total) ? 'all' : 'any';
}

/** Ids of the selected messages the confirmed candidates cover together. */
export function coverageOf(
  confirmed: Candidate[],
  mode: 'all' | 'any',
  messageIds: number[]
): number[] {
  if (!confirmed.length) {
    return [];
  }
  return messageIds.filter((id) =>
    mode === 'all'
      ? confirmed.every((candidate) => candidate.covers.includes(id))
      : confirmed.some((candidate) => candidate.covers.includes(id))
  );
}

/** A name for the folder a rule built from these candidates would sort into. */
export function suggestFolderName(confirmed: Candidate[]): string {
  const first = confirmed[0];
  if (!first) {
    return '';
  }
  switch (first.kind) {
    case 'list':
      return first.label || first.value.split('.')[0] || first.value;
    case 'sender':
    case 'domain': {
      const domain = first.kind === 'domain' ? first.value : domainOf(first.value);
      const name = organisationLabel(domain) || domain;
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
    case 'subjectTag':
      return first.value.replace(/^\[|\]$/g, '');
    case 'subjectPrefix':
      return first.value.replace(/:$/, '');
    default:
      return first.value;
  }
}
