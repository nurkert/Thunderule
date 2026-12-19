/**
 * Application state. Everything the views render lives in signals here;
 * src/ui/state/actions.ts holds the operations that change it.
 */
import { computed, signal } from '@preact/signals';
import type { Expiry, ExpiryMap } from '../../shared/expiry';
import type { HistoryEntry, ProjectMap } from '../../shared/labels';
import type {
  Capabilities,
  FolderInfo,
  FolderRef,
  RestoreRequest,
  Rule,
  RuleList,
  RuleTarget,
  StoredRule,
} from '../../shared/model';
import { findProtectionRule, readProtectionEntries } from '../../shared/protection';

export interface FlatFolder {
  id: string;
  accountId: string;
  path: string;
  name: string;
  depth: number;
  specialUse: string[];
}

export interface AccountInfo {
  id: string;
  name: string;
  type: string;
  rootFolderId: string;
  addresses: string[];
  folders: FlatFolder[];
}

export interface AccountRules {
  list: RuleList | null;
  capabilities: Capabilities | null;
  error: string | null;
}

export interface Settings {
  /** Refuse to add "delete" actions (can also be forced by policy). */
  lockDelete: boolean;
  /** Refuse to add "forward" actions (can also be forced by policy). */
  lockForward: boolean;
  orderHintDismissed: boolean;
  welcomeDismissed: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  lockDelete: false,
  lockForward: false,
  orderHintDismissed: false,
  welcomeDismissed: false,
};

/** One manual run of rules, remembered so it can be undone. */
export interface RunRecord {
  id: string;
  time: number;
  accountId: string;
  ruleNames: string[];
  /** The rule was never saved ("run once"). */
  once: boolean;
  folders: FolderInfo[];
  matched: number;
  /** Messages that were moved, by Message-ID, so they can be moved back. */
  moves: { from: FolderInfo; to: FolderRef; ids: string[] }[];
  /** Read state, stars, tags and priorities to put back, per folder the mail came from. */
  changes?: RestoreRequest[];
  undone: boolean;
}

/** Whether a manual run can still be taken back. */
export function canUndoRun(run: RunRecord): boolean {
  return !run.undone && (run.moves.length > 0 || (run.changes?.length ?? 0) > 0);
}

export interface HitStat {
  count: number;
  last: number | null;
}

/** What the editor is working on. */
export interface Draft {
  accountId: string;
  rule: Rule;
  /** The first Thunderbird filter behind the rule being edited, or null for a new one. */
  target: RuleTarget | null;
  /** The name the edited rule has in the list (without part markers), or null for a new one. */
  originalName: string | null;
  /** The rule as it was when editing began. */
  original: Rule | null;
  expiry: Expiry | null;
  /** Project the rule belongs to; empty for none. */
  project: string;
  /** Folders the live preview looks at. */
  previewFolders: FolderRef[];
  /** Where "back" leads. */
  origin: string;
}

export type ToastTone = 'neutral' | 'ok' | 'warn' | 'danger';

export interface Toast {
  id: number;
  tone: ToastTone;
  text: string;
  /** `undo` marks the action Ctrl+Z triggers. */
  actions: { label: string; undo?: boolean; run: () => void | Promise<void> }[];
  timeout: number;
}

export const ALL_ACCOUNTS = 'all';

export const ready = signal(false);
export const fatalError = signal<string | null>(null);
export const accounts = signal<AccountInfo[]>([]);
export const currentAccountId = signal<string>(ALL_ACCOUNTS);
export const rulesByAccount = signal<Record<string, AccountRules>>({});
export const tags = signal<MessageTag[]>([]);
export const expiry = signal<ExpiryMap>({});
export const settings = signal<Settings>(DEFAULT_SETTINGS);
/** Settings forced by the organisation through managed storage. */
export const policy = signal<Partial<Pick<Settings, 'lockDelete' | 'lockForward'>>>({});
export const runs = signal<RunRecord[]>([]);
/** Project per rule, see src/shared/labels.ts. */
export const projects = signal<ProjectMap>({});
/** Changes made to rules through Thunderule, newest first. */
export const history = signal<HistoryEntry[]>([]);
export const hitStats = signal<Record<string, Record<string, HitStat>>>({});
export const draft = signal<Draft | null>(null);
export const toasts = signal<Toast[]>([]);
/** Text for the screen reader live region. */
export const announcement = signal('');

/** Accounts that can have message filters. */
export const filterAccounts = computed(() =>
  accounts.value.filter((account) => rulesByAccount.value[account.id]?.capabilities?.canHaveFilters)
);

/** The accounts the current view is about. */
export const visibleAccounts = computed(() =>
  currentAccountId.value === ALL_ACCOUNTS
    ? filterAccounts.value
    : filterAccounts.value.filter((account) => account.id === currentAccountId.value)
);

/** The account new rules are created in when nothing else decides it. */
export const primaryAccount = computed<AccountInfo | undefined>(
  () => visibleAccounts.value[0] ?? filterAccounts.value[0]
);

export const effectiveSettings = computed<Settings>(() => ({
  ...settings.value,
  lockDelete: policy.value.lockDelete ?? settings.value.lockDelete,
  lockForward: policy.value.lockForward ?? settings.value.lockForward,
}));

export function accountById(accountId: string): AccountInfo | undefined {
  return accounts.value.find((account) => account.id === accountId);
}

export function rulesOf(accountId: string): StoredRule[] {
  return rulesByAccount.value[accountId]?.list?.rules ?? [];
}

export function capabilitiesOf(accountId: string): Capabilities | null {
  return rulesByAccount.value[accountId]?.capabilities ?? null;
}

export function protectionEntriesOf(accountId: string): string[] {
  return readProtectionEntries(rulesOf(accountId));
}

export function protectionRuleOf(accountId: string): StoredRule | undefined {
  return findProtectionRule(rulesOf(accountId));
}

export function findFolder(ref: Pick<FolderRef, 'accountId' | 'path'>): FlatFolder | undefined {
  return accountById(ref.accountId)?.folders.find((folder) => folder.path === ref.path);
}

export function inboxOf(accountId: string): FlatFolder | undefined {
  const folders = accountById(accountId)?.folders ?? [];
  return folders.find((folder) => folder.specialUse.includes('inbox')) ?? folders[0];
}

export function tagName(key: string): string {
  return tags.value.find((tag) => tag.key === key)?.tag ?? key;
}

export function projectOf(accountId: string, name: string): string {
  return projects.value[accountId]?.[name] ?? '';
}

export function expiryOf(accountId: string, name: string): Expiry | null {
  return expiry.value[accountId]?.[name] ?? null;
}

export function hitsOf(accountId: string, name: string): HitStat | null {
  return hitStats.value[accountId]?.[name] ?? null;
}
