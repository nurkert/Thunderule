/**
 * Temporary rules. Thunderbird filters have no notion of an end date, so
 * Thunderule remembers one per rule (keyed by account and rule name) and the
 * background script disables or removes the rule once that day has passed.
 */

export interface Expiry {
  /** Last day the rule is active, as YYYY-MM-DD in local time. */
  until: string;
  /** What happens afterwards. Disabling is the default: nothing is lost. */
  then: 'disable' | 'delete';
}

/** accountId -> rule name -> expiry */
export type ExpiryMap = Record<string, Record<string, Expiry>>;

export interface DueRule {
  accountId: string;
  name: string;
  then: Expiry['then'];
}

export function toIsoDate(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year!, month! - 1, day!);
  return date.getFullYear() === year && date.getMonth() === month! - 1 && date.getDate() === day;
}

/** Whole days from today until the expiry day; 0 means "today is the last day". */
export function daysLeft(until: string, today: string): number {
  const parse = (iso: string): number => {
    const [year, month, day] = iso.split('-').map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };
  return Math.round((parse(until) - parse(today)) / 86_400_000);
}

export function isExpired(expiry: Expiry, today: string): boolean {
  return daysLeft(expiry.until, today) < 0;
}

/** Rules whose last day has passed and that still exist. */
export function dueRules(
  map: ExpiryMap,
  existing: Record<string, { name: string; enabled: boolean }[]>,
  today: string
): DueRule[] {
  const due: DueRule[] = [];
  for (const [accountId, rules] of Object.entries(map)) {
    const present = existing[accountId];
    if (!present) {
      continue;
    }
    for (const [name, expiry] of Object.entries(rules)) {
      const rule = present.find((candidate) => candidate.name === name);
      if (!rule || !isExpired(expiry, today)) {
        continue;
      }
      // A rule that is already off needs no second "disable".
      if (expiry.then === 'disable' && !rule.enabled) {
        continue;
      }
      due.push({ accountId, name, then: expiry.then });
    }
  }
  return due;
}

/** Drops entries for rules that no longer exist in accounts that could be read. */
export function pruneExpiry(
  map: ExpiryMap,
  existing: Record<string, { name: string }[]>
): ExpiryMap {
  const out: ExpiryMap = {};
  for (const [accountId, rules] of Object.entries(map)) {
    const present = existing[accountId];
    if (!present) {
      // Account not readable right now: keep its entries untouched.
      out[accountId] = rules;
      continue;
    }
    const names = new Set(present.map((rule) => rule.name));
    const kept = Object.fromEntries(Object.entries(rules).filter(([name]) => names.has(name)));
    if (Object.keys(kept).length) {
      out[accountId] = kept;
    }
  }
  return out;
}

export function setExpiry(
  map: ExpiryMap,
  accountId: string,
  name: string,
  expiry: Expiry | null
): ExpiryMap {
  const account = { ...(map[accountId] ?? {}) };
  if (expiry) {
    account[name] = expiry;
  } else {
    delete account[name];
  }
  const out = { ...map };
  if (Object.keys(account).length) {
    out[accountId] = account;
  } else {
    delete out[accountId];
  }
  return out;
}

export function renameExpiry(
  map: ExpiryMap,
  accountId: string,
  oldName: string,
  newName: string
): ExpiryMap {
  const expiry = map[accountId]?.[oldName];
  if (!expiry || oldName === newName) {
    return map;
  }
  return setExpiry(setExpiry(map, accountId, oldName, null), accountId, newName, expiry);
}
