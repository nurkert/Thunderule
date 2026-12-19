/**
 * The JSON rule model. It mirrors Thunderbird's native message filter
 * (nsIMsgFilter) closely enough that every rule round-trips without loss,
 * and it is the only shape that crosses the experiment API boundary.
 */

export const FIELDS = [
  'from',
  'to',
  'cc',
  'toOrCc',
  'allAddresses',
  'subject',
  'body',
  'date',
  'ageInDays',
  'size',
  'priority',
  'status',
  'tag',
  'hasAttachment',
  'junkStatus',
  'junkPercent',
  'junkScoreOrigin',
  'header',
  'custom',
] as const;
export type FieldId = (typeof FIELDS)[number] | 'unknown';

export const OPERATORS = [
  'contains',
  'notContains',
  'is',
  'isNot',
  'beginsWith',
  'endsWith',
  'isEmpty',
  'isNotEmpty',
  'before',
  'after',
  'higherThan',
  'lowerThan',
  'greaterThan',
  'lessThan',
  'inAddressBook',
  'notInAddressBook',
  'matches',
  'notMatches',
] as const;
export type OperatorId = (typeof OPERATORS)[number] | 'unknown';

export const PRIORITIES = ['lowest', 'low', 'normal', 'high', 'highest'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = ['read', 'replied', 'starred', 'forwarded', 'new'] as const;
export type Status = (typeof STATUSES)[number];

export type JunkStatus = 'junk' | 'notJunk';

export interface Term {
  field: FieldId;
  /** Header name when field is "header", e.g. "List-Id". */
  header?: string;
  /** Id of a custom search term registered by another add-on. */
  customId?: string;
  op: OperatorId;
  /**
   * string for text fields, tags, priorities, statuses and dates (YYYY-MM-DD),
   * number for size (KB), age (days) and junk percent, null when the operator
   * takes no value.
   */
  value: string | number | null;
  /** With match "blocks": this condition begins a new alternative. */
  startsBlock?: boolean;
}

/**
 * all = every condition, any = at least one, everything = no conditions,
 * blocks = alternatives: the conditions form blocks (see Term.startsBlock);
 * all conditions of one block must match, and one matching block is enough.
 */
export type MatchMode = 'all' | 'any' | 'blocks' | 'everything';

export const ACTION_TYPES = [
  'move',
  'copy',
  'tag',
  'markRead',
  'markUnread',
  'star',
  'priority',
  'junkScore',
  'forward',
  'reply',
  'delete',
  'ignoreThread',
  'ignoreSubthread',
  'watchThread',
  'stop',
  'deleteFromPop',
  'leaveOnPop',
  'fetchBodyFromPop',
  'custom',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number] | 'unknown';

export interface FolderRef {
  accountId: string;
  path: string;
  name?: string;
  /** Native folder URI. Kept so rules pointing at vanished folders survive. */
  uri?: string;
  missing?: boolean;
}

export interface Action {
  type: ActionType;
  folder?: FolderRef;
  /** Tag key, priority, junk score (0 or 100), forward address or template URI. */
  value?: string | number;
  customId?: string;
}

export interface Triggers {
  manual: boolean;
  incoming: 'off' | 'beforeJunk' | 'afterJunk';
  archive: boolean;
  afterSend: boolean;
  periodic: boolean;
}

/**
 * Why Thunderule shows a rule's conditions (or the whole rule) read-only.
 * Locked parts are always written back untouched.
 */
export type LockReason =
  'unparseable' | 'grouping' | 'mixedBoolean' | 'unknownTerm' | 'unknownAction';

export interface Rule {
  name: string;
  enabled: boolean;
  match: MatchMode;
  terms: Term[];
  actions: Action[];
  triggers: Triggers;
  lock?: LockReason | null;
}

/** A rule as it exists in an account's filter list. */
export interface StoredRule extends Rule {
  accountId: string;
  /** Position in the filter list; filters run in this order. */
  index: number;
  temporary: boolean;
  lock: LockReason | null;
  /**
   * The Thunderbird filters this rule consists of, in order. One entry for
   * an ordinary rule, several for a rule with alternatives (see
   * src/shared/alternatives.ts). When present, `index` is the position in
   * the merged list and these entries carry the raw positions.
   */
  parts?: RuleTarget[];
}

/** Identifies a stored rule; the name guards against stale indexes. */
export interface RuleTarget {
  index: number;
  name: string;
}

export interface RuleList {
  accountId: string;
  rules: StoredRule[];
  logging: boolean;
}

export type FieldOperators = Partial<Record<FieldId, OperatorId[]>>;

export interface Capabilities {
  accountId: string;
  canHaveFilters: boolean;
  serverType: string;
  isNews: boolean;
  periodicMinutes: number;
  /** Valid operators per field for rules that run on incoming mail. */
  incoming: FieldOperators;
  /** Valid operators per field for rules that only run manually or later. */
  manual: FieldOperators;
  customHeaders: string[];
  addressBooks: { uri: string; name: string }[];
  customTerms: { id: string; name: string }[];
  customActions: { id: string; name: string }[];
  /** Message templates for "reply with template": the stored value and its subject. */
  templates: { uri: string; subject: string }[];
}

export interface FolderInfo {
  accountId: string;
  path: string;
  name: string;
}

export interface PreviewMessage {
  id: number;
  date: number;
  author: string;
  subject: string;
  read: boolean;
  flagged: boolean;
  size: number;
  tags: string[];
  headerMessageId: string;
  folder: FolderInfo;
  watched: boolean;
}

export type PreviewWarningCode =
  'bodyNeedsOffline' | 'headerNeedsOffline' | 'folderUnavailable' | 'searchFailed';

export interface PreviewWarning {
  code: PreviewWarningCode;
  folder: FolderInfo;
  detail?: string;
}

export interface PreviewRequest {
  /** A newer request on the same channel cancels the older one. */
  channel: string;
  accountId: string;
  rule: Rule & { index?: number; originalName?: string };
  folders: Pick<FolderRef, 'accountId' | 'path'>[];
  /** Maximum number of messages returned in full (the count is always exact). */
  limit?: number;
  /** Also return the Message-ID of every match, e.g. to undo a run later. */
  collectIds?: boolean;
  /** Lower-case address fragments to flag among the matches (protection list). */
  watch?: string[];
}

/** A matching message with the state a run might change. */
export interface PreviewId {
  /** Message-ID header. */
  id: string;
  folder: string;
  accountId: string;
  read: boolean;
  flagged: boolean;
  tags: string[];
  /** Thunderbird's numeric priority (nsMsgPriority). */
  priority: number;
}

export interface PreviewResult {
  channel: string;
  cancelled: boolean;
  scanned: number;
  matched: number;
  watched: number;
  messages: PreviewMessage[];
  truncated: boolean;
  warnings: PreviewWarning[];
  folders: { folder: FolderInfo; total: number; matched: number }[];
  ids?: PreviewId[];
}

export interface RunRequest {
  accountId: string;
  rules: (Rule & { index?: number; originalName?: string })[];
  folders: Pick<FolderRef, 'accountId' | 'path'>[];
}

export interface UndoMoveRequest {
  from: Pick<FolderRef, 'accountId' | 'path'>;
  to: Pick<FolderRef, 'accountId' | 'path'>;
  messageIds: string[];
}

/** What to put back in one folder to take a run back. Lists hold Message-IDs. */
export interface RestoreRequest {
  folder: Pick<FolderRef, 'accountId' | 'path'>;
  markUnread?: string[];
  markRead?: string[];
  unflag?: string[];
  /** tag key -> messages the tag was added to */
  removeTags?: Record<string, string[]>;
  /** previous numeric priority -> messages */
  priorities?: Record<string, string[]>;
}

export interface ExplainResult {
  accountId: string;
  matches: {
    index: number;
    name: string;
    enabled: boolean;
    /** The rule moves, deletes or stops, so later rules never see the message. */
    terminal: boolean;
    error: string | null;
  }[];
}

export interface SenderStat {
  address: string;
  name: string;
  count: number;
  unread: number;
  oldest: number;
  newest: number;
  size: number;
  /** The address is in one of the user's address books. */
  known: boolean;
}

export interface DomainStat {
  domain: string;
  count: number;
  unread: number;
  senders: number;
  oldest: number;
  newest: number;
}

export interface TagStat {
  tag: string;
  count: number;
  unread: number;
  oldest: number;
  newest: number;
}

export interface ScanResult {
  total: number;
  unread: number;
  senderCount: number;
  senders: SenderStat[];
  domains: DomainStat[];
  tags: TagStat[];
  folders: { folder: FolderInfo; total: number }[];
}

export interface LogEntry {
  time: number | null;
  rawTime: string;
  rule: string;
  author: string;
  subject: string;
  messageDate: string;
  action: ActionType;
  detail: string;
  messageId?: string;
  folder?: FolderRef;
}

export interface Progress {
  channel: string;
  kind: 'preview' | 'scan';
  done: number;
  total: number;
}

export interface BackupInfo {
  name: string;
  size: number;
  created: number;
}

/** The surface of `messenger.thunderule`, implemented in src/experiment/api.js. */
export interface ThunderuleApi {
  getCapabilities(accountId: string): Promise<Capabilities>;
  listRules(accountId: string): Promise<RuleList>;
  /** Creates a rule (no target) or updates the rule the target points at. */
  saveRule(
    accountId: string,
    request: { target?: RuleTarget | null; rule: Rule; position?: number }
  ): Promise<RuleList>;
  deleteRules(accountId: string, targets: RuleTarget[]): Promise<RuleList>;
  setRulesEnabled(accountId: string, targets: RuleTarget[], enabled: boolean): Promise<RuleList>;
  moveRule(accountId: string, target: RuleTarget, toIndex: number): Promise<RuleList>;
  preview(request: PreviewRequest): Promise<PreviewResult>;
  cancelPreview(channel: string): Promise<void>;
  runRules(request: RunRequest): Promise<{ folders: FolderInfo[] }>;
  undoMove(request: UndoMoveRequest): Promise<{ moved: number; missing: number }>;
  restoreMessages(request: RestoreRequest): Promise<{ restored: number }>;
  explainMessage(request: {
    messageId: number;
    headers?: Record<string, string[]>;
  }): Promise<ExplainResult>;
  scanFolders(request: {
    channel?: string;
    folders: Pick<FolderRef, 'accountId' | 'path'>[];
    top?: number;
  }): Promise<ScanResult>;
  setLogging(accountId: string, enabled: boolean): Promise<{ logging: boolean }>;
  readLog(
    accountId: string,
    options?: { since?: number; limit?: number }
  ): Promise<{ logging: boolean; entries: LogEntry[] }>;
  clearLog(accountId: string): Promise<void>;
  createBackup(accountId: string): Promise<{ name: string | null }>;
  listBackups(accountId: string): Promise<{ directory: string; backups: BackupInfo[] }>;
  restoreBackup(accountId: string, name: string): Promise<RuleList>;
  onProgress: {
    addListener(listener: (progress: Progress) => void): void;
    removeListener(listener: (progress: Progress) => void): void;
  };
}

export const DEFAULT_TRIGGERS: Triggers = {
  manual: true,
  incoming: 'beforeJunk',
  archive: false,
  afterSend: false,
  periodic: false,
};

export function emptyRule(): Rule {
  return {
    name: '',
    enabled: true,
    match: 'all',
    terms: [],
    actions: [],
    triggers: { ...DEFAULT_TRIGGERS },
    lock: null,
  };
}

/** The (first) Thunderbird filter behind a rule. */
export function targetOf(rule: Pick<StoredRule, 'index' | 'name' | 'parts'>): RuleTarget {
  return rule.parts?.[0] ?? { index: rule.index, name: rule.name };
}

/** Strips list bookkeeping so a stored rule can be saved, exported or compared. */
export function toRule(rule: Rule): Rule {
  return {
    name: rule.name,
    enabled: rule.enabled,
    match: rule.match,
    terms: rule.terms.map((term) => ({ ...term })),
    actions: rule.actions.map((action) => ({
      ...action,
      folder: action.folder ? { ...action.folder } : undefined,
    })),
    triggers: { ...rule.triggers },
    lock: rule.lock ?? null,
  };
}
