/**
 * Operations that change application state. Views call these; they talk to
 * the experiment API, keep the signals in src/ui/state/store.ts in sync and
 * report what happened through toasts.
 */
import { batch } from '@preact/signals';
import { pruneExpiry, renameExpiry, setExpiry } from '../../shared/expiry';
import type { Expiry, ExpiryMap } from '../../shared/expiry';
import { removesFromFolder } from '../../shared/fields';
import { targetOf, toRule } from '../../shared/model';
import type {
  FolderInfo,
  FolderRef,
  PreviewResult,
  Rule,
  RuleList,
  RuleTarget,
  StoredRule,
} from '../../shared/model';
import {
  PROTECTION_RULE_NAMES,
  buildProtectionRule,
  isProtectionRule,
} from '../../shared/protection';
import { uniqueName } from '../../shared/validate';
import { plural, t } from '../i18n';
import type { MessageKey } from '../i18n';
import {
  DEFAULT_SETTINGS,
  accountById,
  accounts,
  announcement,
  currentAccountId,
  expiry,
  fatalError,
  hitStats,
  policy,
  protectionEntriesOf,
  protectionRuleOf,
  ready,
  rulesByAccount,
  rulesOf,
  runs,
  settings,
  tags,
  toasts,
} from './store';
import type {
  AccountInfo,
  FlatFolder,
  HitStat,
  RunRecord,
  Settings,
  Toast,
  ToastTone,
} from './store';

const api = messenger.thunderule;
const MAX_RUNS = 40;
/** A manual run remembers at most this many moved messages per folder for undo. */
export const UNDO_LIMIT = 5000;
const HIT_WINDOW_DAYS = 30;

// ---------------------------------------------------------------------------
// Errors, toasts, announcements
// ---------------------------------------------------------------------------

export function errorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /^([A-Z_]+)(:|$)/.exec(message)?.[1] ?? 'UNKNOWN';
}

/** A message a person can act on, falling back to the raw error text. */
export function errorText(error: unknown): string {
  const code = errorCode(error);
  const key = `error_${code}` as MessageKey;
  const known = t(key);
  if (known !== key) {
    return known;
  }
  const message = error instanceof Error ? error.message : String(error);
  return t('error_UNKNOWN', { detail: message });
}

let toastId = 0;

export function toast(
  text: string,
  options: { tone?: ToastTone; actions?: Toast['actions']; timeout?: number } = {}
): number {
  const id = ++toastId;
  const entry: Toast = {
    id,
    text,
    tone: options.tone ?? 'neutral',
    actions: options.actions ?? [],
    timeout: options.timeout ?? (options.actions?.length ? 12_000 : 8000),
  };
  // Keep the stack short; the oldest message gives way.
  toasts.value = [...toasts.value.slice(-2), entry];
  announcement.value = text;
  return id;
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((entry) => entry.id !== id);
}

export function reportError(error: unknown): void {
  console.error(error);
  toast(errorText(error), { tone: 'danger', timeout: 9000 });
}

export function announce(text: string): void {
  announcement.value = text;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function flatten(folder: MailFolder, depth: number, out: FlatFolder[]): void {
  if (!folder.isRoot && !folder.isVirtual) {
    out.push({
      id: folder.id,
      accountId: folder.accountId,
      path: folder.path,
      name: folder.name,
      depth,
      specialUse: folder.specialUse ?? [],
    });
  }
  for (const child of folder.subFolders ?? []) {
    flatten(child, folder.isRoot ? 0 : depth + 1, out);
  }
}

async function loadAccounts(): Promise<AccountInfo[]> {
  const list = await messenger.accounts.list(true);
  return list.map((account) => {
    const folders: FlatFolder[] = [];
    if (account.rootFolder) {
      flatten(account.rootFolder, 0, folders);
    }
    return {
      id: account.id,
      name: account.name,
      type: account.type,
      addresses: account.identities.map((identity) => identity.email.toLowerCase()).filter(Boolean),
      folders,
    };
  });
}

export async function refreshFolders(): Promise<void> {
  accounts.value = await loadAccounts();
}

function applyList(list: RuleList): RuleList {
  const current = rulesByAccount.value[list.accountId];
  rulesByAccount.value = {
    ...rulesByAccount.value,
    [list.accountId]: { capabilities: current?.capabilities ?? null, error: null, list },
  };
  return list;
}

export async function refreshRules(accountId: string): Promise<void> {
  try {
    applyList(await api.listRules(accountId));
  } catch (error) {
    const current = rulesByAccount.value[accountId];
    rulesByAccount.value = {
      ...rulesByAccount.value,
      [accountId]: {
        capabilities: current?.capabilities ?? null,
        list: current?.list ?? null,
        error: errorText(error),
      },
    };
  }
}

async function loadAccountRules(accountId: string): Promise<void> {
  try {
    const capabilities = await api.getCapabilities(accountId);
    const list = capabilities.canHaveFilters ? await api.listRules(accountId) : null;
    rulesByAccount.value = {
      ...rulesByAccount.value,
      [accountId]: { capabilities, list, error: null },
    };
  } catch (error) {
    rulesByAccount.value = {
      ...rulesByAccount.value,
      [accountId]: { capabilities: null, list: null, error: errorText(error) },
    };
  }
}

export async function refreshAll(): Promise<void> {
  await refreshFolders();
  await Promise.all(accounts.value.map((account) => loadAccountRules(account.id)));
  await saveExpiry(pruneExpiry(expiry.value, existingRuleNames()));
}

function existingRuleNames(): Record<string, { name: string }[]> {
  const out: Record<string, { name: string }[]> = {};
  for (const [accountId, entry] of Object.entries(rulesByAccount.value)) {
    if (entry.list) {
      out[accountId] = entry.list.rules;
    }
  }
  return out;
}

export async function init(): Promise<void> {
  try {
    const stored = await messenger.storage.local.get(['settings', 'expiry', 'runs', 'accountId']);
    let managed: Record<string, unknown> = {};
    try {
      managed = await messenger.storage.managed.get(null);
    } catch {
      // No policy deployed, which is the normal case.
    }
    batch(() => {
      settings.value = {
        ...DEFAULT_SETTINGS,
        ...(stored.settings as Partial<Settings> | undefined),
      };
      expiry.value = (stored.expiry as ExpiryMap | undefined) ?? {};
      runs.value = (stored.runs as RunRecord[] | undefined) ?? [];
      policy.value = {
        ...(typeof managed.lockDelete === 'boolean' ? { lockDelete: managed.lockDelete } : {}),
        ...(typeof managed.lockForward === 'boolean' ? { lockForward: managed.lockForward } : {}),
      };
    });
    tags.value = await messenger.messages.tags.list().catch(() => []);
    await refreshAll();
    const wanted = stored.accountId;
    if (typeof wanted === 'string' && accounts.value.some((account) => account.id === wanted)) {
      currentAccountId.value = wanted;
    }
    messenger.storage.onChanged.addListener((changes, area) => {
      // The background script expires temporary rules while the tab is open.
      if (area === 'local' && changes.expiry) {
        expiry.value = (changes.expiry.newValue as ExpiryMap | undefined) ?? {};
        void Promise.all(accounts.value.map((account) => refreshRules(account.id)));
      }
    });
    ready.value = true;
    void loadAllHitStats();
  } catch (error) {
    console.error(error);
    fatalError.value = errorText(error);
  }
}

export function selectAccount(accountId: string): void {
  currentAccountId.value = accountId;
  void messenger.storage.local.set({ accountId });
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  settings.value = { ...settings.value, ...patch };
  await messenger.storage.local.set({ settings: settings.value });
}

async function saveExpiry(map: ExpiryMap): Promise<void> {
  if (JSON.stringify(map) === JSON.stringify(expiry.value)) {
    return;
  }
  expiry.value = map;
  await messenger.storage.local.set({ expiry: map });
}

async function saveRuns(list: RunRecord[]): Promise<void> {
  runs.value = list.slice(0, MAX_RUNS);
  await messenger.storage.local.set({ runs: runs.value });
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** New rules go to the top, but never above the protection list. */
export function defaultPosition(accountId: string): number {
  return protectionRuleOf(accountId) ? 1 : 0;
}

export interface SaveRequest {
  accountId: string;
  target: RuleTarget | null;
  rule: Rule;
  position?: number;
  /** undefined keeps the stored expiry, null removes it. */
  expiry?: Expiry | null;
}

export async function saveRule(request: SaveRequest): Promise<StoredRule> {
  const { accountId, target, rule } = request;
  const name = rule.name.trim();
  const list = applyList(
    await api.saveRule(accountId, {
      target,
      rule: { ...toRule(rule), name },
      position: request.position ?? defaultPosition(accountId),
    })
  );
  let map = expiry.value;
  if (target && target.name !== name) {
    map = renameExpiry(map, accountId, target.name, name);
  }
  if (request.expiry !== undefined) {
    map = setExpiry(map, accountId, name, request.expiry);
  }
  await saveExpiry(map);
  const saved = list.rules.find((candidate) => candidate.name === name);
  if (!saved) {
    throw new Error('STALE: saved rule not found');
  }
  return saved;
}

export async function setRulesEnabled(
  accountId: string,
  rules: StoredRule[],
  enabled: boolean
): Promise<void> {
  const changed = rules.filter((rule) => rule.enabled !== enabled);
  if (!changed.length) {
    return;
  }
  applyList(await api.setRulesEnabled(accountId, changed.map(targetOf), enabled));
  if (changed.length > 1) {
    const names = changed.map((rule) => rule.name);
    toast(plural(enabled ? 'toastEnabled' : 'toastDisabled', changed.length), {
      actions: [
        {
          label: t('undo'),
          undo: true,
          run: async () => {
            const again = rulesOf(accountId).filter((rule) => names.includes(rule.name));
            applyList(await api.setRulesEnabled(accountId, again.map(targetOf), !enabled));
          },
        },
      ],
    });
  }
}

export async function moveRule(
  accountId: string,
  rule: StoredRule,
  toIndex: number
): Promise<void> {
  const count = rulesOf(accountId).length;
  // Nothing but the protection list itself may sit above it.
  const floor = protectionRuleOf(accountId) && !isProtectionRule(rule) ? 1 : 0;
  const clamped = Math.max(floor, Math.min(toIndex, count - 1));
  if (clamped === rule.index) {
    return;
  }
  applyList(await api.moveRule(accountId, targetOf(rule), clamped));
  announce(t('announceMoved', { name: rule.name, position: clamped + 1, total: count }));
}

/**
 * Deletes rules and offers to bring them back. Rules whose conditions
 * Thunderule cannot express cannot be re-created, so the caller confirms
 * those first; they are restored from the automatic backup if needed.
 */
export async function deleteRules(accountId: string, rules: StoredRule[]): Promise<void> {
  if (!rules.length) {
    return;
  }
  const snapshot = [...rules].sort((a, b) => a.index - b.index);
  const expiries = snapshot.map((rule) => expiry.value[accountId]?.[rule.name] ?? null);
  applyList(await api.deleteRules(accountId, snapshot.map(targetOf)));
  const restorable = snapshot.filter((rule) => !rule.lock);
  toast(
    snapshot.length === 1
      ? t('toastRuleDeleted', { name: snapshot[0]!.name })
      : plural('toastRulesDeleted', snapshot.length),
    {
      timeout: 12_000,
      actions: restorable.length
        ? [
            {
              label: t('undo'),
              undo: true,
              run: async () => {
                for (const [i, rule] of snapshot.entries()) {
                  if (rule.lock) {
                    continue;
                  }
                  await saveRule({
                    accountId,
                    target: null,
                    rule,
                    position: rule.index,
                    expiry: expiries[i] ?? undefined,
                  });
                }
                toast(plural('toastRulesRestored', restorable.length), { tone: 'ok' });
              },
            },
          ]
        : [],
    }
  );
}

export async function duplicateRule(accountId: string, rule: StoredRule): Promise<StoredRule> {
  const names = rulesOf(accountId).map((candidate) => candidate.name);
  const copy: Rule = {
    ...toRule(rule),
    name: uniqueName(t('copyOf', { name: rule.name }), names),
    enabled: false,
  };
  const saved = await saveRule({ accountId, target: null, rule: copy, position: rule.index + 1 });
  toast(t('toastDuplicated', { name: saved.name }));
  return saved;
}

export async function copyRuleToAccount(rule: StoredRule, toAccountId: string): Promise<void> {
  const names = rulesOf(toAccountId).map((candidate) => candidate.name);
  const copy: Rule = { ...toRule(rule), name: uniqueName(rule.name, names), enabled: false };
  await saveRule({ accountId: toAccountId, target: null, rule: copy });
  toast(
    t('toastCopiedToAccount', { name: rule.name, account: accountById(toAccountId)?.name ?? '' }),
    {
      tone: 'ok',
    }
  );
}

export async function saveProtection(accountId: string, entries: string[]): Promise<void> {
  const existing = protectionRuleOf(accountId);
  const rule = buildProtectionRule(entries, existing?.name ?? PROTECTION_RULE_NAMES[0]);
  if (!rule.terms.length) {
    if (existing) {
      applyList(await api.deleteRules(accountId, [targetOf(existing)]));
    }
    return;
  }
  await saveRule({ accountId, target: existing ? targetOf(existing) : null, rule, position: 0 });
  const stored = protectionRuleOf(accountId);
  if (stored && stored.index !== 0) {
    applyList(await api.moveRule(accountId, targetOf(stored), 0));
  }
}

export async function protectSender(accountId: string, entry: string): Promise<void> {
  const before = protectionEntriesOf(accountId);
  if (before.includes(entry.toLowerCase())) {
    return;
  }
  await saveProtection(accountId, [...before, entry]);
  toast(t('toastProtected', { entry }), {
    tone: 'ok',
    actions: [{ label: t('undo'), undo: true, run: () => saveProtection(accountId, before) }],
  });
}

export async function createFolder(
  parent: FlatFolder | AccountInfo,
  name: string
): Promise<FlatFolder> {
  const parentId = 'path' in parent ? parent.id : `${parent.id}://`;
  const created = await messenger.folders.create(parentId, name);
  await refreshFolders();
  return {
    id: created.id,
    accountId: created.accountId,
    path: created.path,
    name: created.name,
    depth: 0,
    specialUse: created.specialUse ?? [],
  };
}

// ---------------------------------------------------------------------------
// Running rules
// ---------------------------------------------------------------------------

type RunnableRule = Rule & { index?: number; originalName?: string };

export interface RunPlan {
  accountId: string;
  rules: RunnableRule[];
  folders: FolderRef[];
  once: boolean;
  /** One dry run per rule, in order. */
  previews: PreviewResult[];
  matched: number;
  /** Matches from protected senders; these stay where they are. */
  watched: number;
  incomplete: boolean;
  /** Name of a rule that was saved together with this run. */
  newRuleName?: string;
}

/** Dry-runs the rules so the confirmation can say exactly what will happen. */
export async function planRun(
  accountId: string,
  rules: RunnableRule[],
  folders: FolderRef[],
  once: boolean
): Promise<RunPlan> {
  const watch = protectionEntriesOf(accountId);
  const previews: PreviewResult[] = [];
  for (const [i, rule] of rules.entries()) {
    previews.push(
      await api.preview({
        channel: `run-${i}`,
        accountId,
        rule,
        folders,
        limit: 5,
        collectIds: true,
        watch,
      })
    );
  }
  return {
    accountId,
    rules,
    folders,
    once,
    previews,
    matched: previews.reduce((sum, preview) => sum + preview.matched, 0),
    watched: previews.reduce((sum, preview) => sum + preview.watched, 0),
    incomplete: previews.some((preview) => preview.warnings.length > 0),
  };
}

/**
 * Runs the planned rules. `quiet` leaves the result to the caller, for views
 * that show it in place.
 */
export async function executeRun(
  plan: RunPlan,
  options: { quiet?: boolean } = {}
): Promise<RunRecord> {
  const { accountId, rules } = plan;
  const protection = protectionRuleOf(accountId);
  // A manual run only sees the rules it is given, so the protection list has to come along.
  const guarded =
    protection && protection.enabled && rules.some((rule) => removesFromFolder(rule.actions))
      ? [protection, ...rules.filter((rule) => !isProtectionRule(rule))]
      : rules;
  const result = await api.runRules({ accountId, rules: guarded, folders: plan.folders });

  const claimed = new Set<string>();
  const moves: RunRecord['moves'] = [];
  rules.forEach((rule, i) => {
    const target = rule.actions.find((action) => action.type === 'move')?.folder;
    const deletes = rule.actions.some((action) => action.type === 'delete');
    const byFolder = new Map<string, { from: FolderInfo; ids: string[] }>();
    for (const hit of plan.previews[i]?.ids ?? []) {
      const key = `${hit.accountId}\n${hit.folder}\n${hit.id}`;
      if (claimed.has(key)) {
        continue;
      }
      claimed.add(key);
      if (!target || deletes) {
        continue;
      }
      const folderKey = `${hit.accountId}\n${hit.folder}`;
      let entry = byFolder.get(folderKey);
      if (!entry) {
        const info = result.folders.find(
          (folder) => folder.accountId === hit.accountId && folder.path === hit.folder
        );
        entry = {
          from: info ?? { accountId: hit.accountId, path: hit.folder, name: hit.folder },
          ids: [],
        };
        byFolder.set(folderKey, entry);
      }
      entry.ids.push(hit.id);
    }
    for (const entry of byFolder.values()) {
      moves.push({ from: entry.from, to: target!, ids: entry.ids.slice(0, UNDO_LIMIT) });
    }
  });

  const record: RunRecord = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: Date.now(),
    accountId,
    ruleNames: rules.map((rule) => rule.name),
    once: plan.once,
    folders: result.folders,
    matched: plan.matched - plan.watched,
    moves,
    undone: false,
  };
  await saveRuns([record, ...runs.value]);
  void loadHitStats(accountId);

  if (!options.quiet) {
    toast(plural('toastRunDone', record.matched), {
      tone: 'ok',
      timeout: 15_000,
      actions: moves.length
        ? [{ label: t('undo'), undo: true, run: () => undoRun(record.id, plan.newRuleName) }]
        : [],
    });
  }
  return record;
}

/**
 * Moves the messages of a run back. When the run came with a freshly saved
 * rule, say that the rule is still active and offer to delete it: otherwise
 * the next incoming mail is sorted away again.
 */
export async function undoRun(runId: string, newRuleName?: string): Promise<void> {
  const record = runs.value.find((run) => run.id === runId);
  if (!record || record.undone || !record.moves.length) {
    return;
  }
  let moved = 0;
  let missing = 0;
  for (const move of record.moves) {
    const result = await api.undoMove({ from: move.to, to: move.from, messageIds: move.ids });
    moved += result.moved;
    missing += result.missing;
  }
  await saveRuns(runs.value.map((run) => (run.id === runId ? { ...run, undone: true } : run)));
  toast(missing ? t('toastUndoPartial', { moved, missing }) : plural('toastUndoDone', moved), {
    tone: missing ? 'warn' : 'ok',
  });
  const rule = newRuleName
    ? rulesOf(record.accountId).find((candidate) => candidate.name === newRuleName)
    : undefined;
  if (rule) {
    toast(t('toastRuleStillActive', { name: rule.name }), {
      timeout: 15_000,
      actions: [
        {
          label: t('deleteRule'),
          run: () => deleteRules(record.accountId, [rule]).catch(reportError),
        },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Hit statistics from Thunderbird's filter log
// ---------------------------------------------------------------------------

export async function loadHitStats(accountId: string): Promise<void> {
  const entry = rulesByAccount.value[accountId];
  if (!entry?.list?.logging) {
    return;
  }
  try {
    const since = Date.now() - HIT_WINDOW_DAYS * 86_400_000;
    const log = await api.readLog(accountId, { since, limit: 20_000 });
    const stats: Record<string, HitStat> = {};
    const seen = new Set<string>();
    for (const item of log.entries) {
      // One message can produce several log lines, one per action.
      const key = `${item.rule}\n${item.author}\n${item.subject}\n${item.messageDate}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const stat = (stats[item.rule] ??= { count: 0, last: null });
      stat.count++;
      if (item.time != null && (stat.last == null || item.time > stat.last)) {
        stat.last = item.time;
      }
    }
    hitStats.value = { ...hitStats.value, [accountId]: stats };
  } catch (error) {
    console.warn('Thunderule: could not read the filter log', error);
  }
}

export async function loadAllHitStats(): Promise<void> {
  await Promise.all(accounts.value.map((account) => loadHitStats(account.id)));
}

export async function setLogging(accountId: string, enabled: boolean): Promise<void> {
  await api.setLogging(accountId, enabled);
  await refreshRules(accountId);
  if (enabled) {
    await loadHitStats(accountId);
  }
}
