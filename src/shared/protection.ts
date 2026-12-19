/**
 * The protection list: senders no rule may sort away.
 *
 * It is stored as an ordinary Thunderbird filter at the very top of the
 * account's list: "if the sender contains A or B or C, stop applying further
 * rules". That keeps the promise honest (it works without Thunderule
 * installed) and visible in Thunderbird's own filter dialog.
 */
import type { Rule, StoredRule } from './model';

/** Names under which the protection rule is recognised (current name first). */
export const PROTECTION_RULE_NAMES = ['Thunderule: Schutzliste', 'Thunderule: Protected senders'];

export function isProtectionRule(rule: Pick<Rule, 'name'>): boolean {
  return PROTECTION_RULE_NAMES.includes(rule.name);
}

export function findProtectionRule<T extends Pick<Rule, 'name'>>(rules: T[]): T | undefined {
  return rules.find(isProtectionRule);
}

/** Normalises an entry: an address, "@domain" or a bare domain. */
export function normalizeEntry(raw: string): string {
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/^mailto:/, '');
  if (!value) {
    return '';
  }
  if (value.includes('@')) {
    return value;
  }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) ? `@${value}` : value;
}

export function readProtectionEntries(rules: Pick<Rule, 'name' | 'terms'>[]): string[] {
  const rule = findProtectionRule(rules);
  if (!rule) {
    return [];
  }
  return rule.terms
    .filter((term) => term.field === 'from' && typeof term.value === 'string')
    .map((term) => String(term.value).toLowerCase());
}

export function buildProtectionRule(entries: string[], name = PROTECTION_RULE_NAMES[0]!): Rule {
  const unique = [...new Set(entries.map(normalizeEntry).filter(Boolean))].sort();
  return {
    name,
    enabled: true,
    match: 'any',
    terms: unique.map((value) => ({
      field: 'from' as const,
      // "@example.org" must not match "@example.org.evil.test".
      op: value.startsWith('@') ? ('endsWith' as const) : ('contains' as const),
      value,
    })),
    actions: [{ type: 'stop' }],
    triggers: {
      manual: true,
      incoming: 'beforeJunk',
      archive: false,
      afterSend: false,
      periodic: false,
    },
    lock: null,
  };
}

/** Whether an author header ("Name <a@b.c>") is covered by the protection list. */
export function isProtectedAuthor(author: string, entries: string[]): boolean {
  const lower = author.toLowerCase();
  const address = /<([^<>\s]+@[^<>\s]+)>/.exec(lower)?.[1] ?? lower.trim();
  return entries.some((entry) =>
    entry.startsWith('@') ? address.endsWith(entry) : lower.includes(entry)
  );
}

/** The protection rule only works from the top of the list. */
export function protectionIsFirst(rules: Pick<StoredRule, 'name' | 'index'>[]): boolean {
  const rule = findProtectionRule(rules);
  return !rule || rule.index === 0;
}
