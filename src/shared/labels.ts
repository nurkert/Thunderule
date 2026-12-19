/**
 * Per-rule extras Thunderbird filters have no place for: the project a rule
 * belongs to and the history of changes made through Thunderule. Both are
 * kept in the add-on's local storage, keyed by account and rule name.
 */
import type { Rule } from './model';

/** accountId -> rule name -> project name */
export type ProjectMap = Record<string, Record<string, string>>;

export function setProject(
  map: ProjectMap,
  accountId: string,
  ruleName: string,
  project: string | null
): ProjectMap {
  const account = { ...(map[accountId] ?? {}) };
  const value = project?.trim() ?? '';
  if (value) {
    account[ruleName] = value;
  } else {
    delete account[ruleName];
  }
  const out = { ...map };
  if (Object.keys(account).length) {
    out[accountId] = account;
  } else {
    delete out[accountId];
  }
  return out;
}

export function renameProjectRule(
  map: ProjectMap,
  accountId: string,
  oldName: string,
  newName: string
): ProjectMap {
  const project = map[accountId]?.[oldName];
  if (!project || oldName === newName) {
    return map;
  }
  return setProject(setProject(map, accountId, oldName, null), accountId, newName, project);
}

/** Drops entries of rules that no longer exist in accounts that could be read. */
export function pruneProjects(
  map: ProjectMap,
  existing: Record<string, { name: string }[]>
): ProjectMap {
  const out: ProjectMap = {};
  for (const [accountId, rules] of Object.entries(map)) {
    const present = existing[accountId];
    if (!present) {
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

/** Project names in use in an account, sorted. */
export function projectNames(map: ProjectMap, accountId: string): string[] {
  return [...new Set(Object.values(map[accountId] ?? {}))].sort((a, b) => a.localeCompare(b));
}

export type HistoryKind = 'created' | 'changed' | 'deleted';

export interface HistoryEntry {
  id: string;
  time: number;
  accountId: string;
  /** The rule's name after the change (before it, for a deletion). */
  name: string;
  kind: HistoryKind;
  before: Rule | null;
  after: Rule | null;
  /** The entry has been taken back. */
  reverted?: boolean;
}

export const MAX_HISTORY = 100;

/** Adds an entry at the front and drops the oldest beyond the limit. Unchanged saves are not recorded. */
export function addHistory(
  history: HistoryEntry[],
  entry: Omit<HistoryEntry, 'id' | 'kind'>
): HistoryEntry[] {
  const kind: HistoryKind = !entry.before ? 'created' : !entry.after ? 'deleted' : 'changed';
  if (kind === 'changed' && JSON.stringify(entry.before) === JSON.stringify(entry.after)) {
    return history;
  }
  const id = `${entry.time}-${history.length}-${entry.name}`;
  return [{ ...entry, id, kind }, ...history].slice(0, MAX_HISTORY);
}
