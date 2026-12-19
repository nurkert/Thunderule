/**
 * Export and import of rules as a readable, diff-friendly JSON file.
 * Keys are written in a fixed order and nothing volatile besides the export
 * time is included, so two exports of the same rules differ in one line.
 */
import { ACTION_TYPES, FIELDS, OPERATORS } from './model';
import type { Action, FolderRef, Rule, Term } from './model';

export const EXPORT_FORMAT = 'thunderule-rules';
export const EXPORT_VERSION = 1;
/** A file that holds the rules of several accounts, one ExportFile each. */
export const EXPORT_SET_FORMAT = 'thunderule-rule-set';

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  account: { id: string; name: string };
  rules: Rule[];
}

function cleanFolder(folder: FolderRef): FolderRef {
  return { accountId: folder.accountId, path: folder.path, name: folder.name, uri: folder.uri };
}

function cleanAction(action: Action): Action {
  const out: Action = { type: action.type };
  if (action.folder) {
    out.folder = cleanFolder(action.folder);
  }
  if (action.value !== undefined) {
    out.value = action.value;
  }
  if (action.customId !== undefined) {
    out.customId = action.customId;
  }
  return out;
}

function cleanTerm(term: Term): Term {
  const out: Term = { field: term.field, op: term.op, value: term.value };
  if (term.header !== undefined) {
    out.header = term.header;
  }
  if (term.customId !== undefined) {
    out.customId = term.customId;
  }
  if (term.startsBlock) {
    out.startsBlock = true;
  }
  return out;
}

export function cleanRule(rule: Rule): Rule {
  return {
    name: rule.name,
    enabled: rule.enabled,
    match: rule.match,
    terms: rule.terms.map(cleanTerm),
    actions: rule.actions.map(cleanAction),
    triggers: {
      manual: rule.triggers.manual,
      incoming: rule.triggers.incoming,
      archive: rule.triggers.archive,
      afterSend: rule.triggers.afterSend,
      periodic: rule.triggers.periodic,
    },
  };
}

/**
 * Rules whose conditions Thunderule cannot express are left out of an export:
 * importing them elsewhere would silently change what they do.
 */
export function exportRules(
  account: { id: string; name: string },
  rules: Rule[],
  now = new Date()
): { file: ExportFile; skipped: string[] } {
  const skipped = rules.filter((rule) => rule.lock).map((rule) => rule.name);
  return {
    file: {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: now.toISOString(),
      account,
      rules: rules.filter((rule) => !rule.lock).map(cleanRule),
    },
    skipped,
  };
}

export interface ExportSet {
  format: typeof EXPORT_SET_FORMAT;
  version: number;
  exportedAt: string;
  accounts: ExportFile[];
}

export function exportRuleSet(files: ExportFile[], now = new Date()): ExportSet {
  return {
    format: EXPORT_SET_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    accounts: files,
  };
}

export function serializeExport(file: ExportFile | ExportSet): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

export class ImportError extends Error {
  constructor(
    public readonly code:
      'notJson' | 'wrongFormat' | 'newerVersion' | 'invalidRule' | 'noAccountMatch',
    detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ImportError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRule(raw: unknown, position: number): Rule {
  const bad = (what: string): ImportError =>
    new ImportError('invalidRule', `rule ${position + 1}: ${what}`);
  if (!isRecord(raw)) {
    throw bad('not an object');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    throw bad('name missing');
  }
  if (
    raw.match !== 'all' &&
    raw.match !== 'any' &&
    raw.match !== 'blocks' &&
    raw.match !== 'everything'
  ) {
    throw bad('match must be all, any, blocks or everything');
  }
  if (!Array.isArray(raw.terms) || !Array.isArray(raw.actions)) {
    throw bad('terms and actions must be lists');
  }
  const terms = raw.terms.map((term: unknown): Term => {
    if (!isRecord(term)) {
      throw bad('condition is not an object');
    }
    if (!(FIELDS as readonly unknown[]).includes(term.field)) {
      throw bad(`unknown field ${String(term.field)}`);
    }
    if (!(OPERATORS as readonly unknown[]).includes(term.op)) {
      throw bad(`unknown operator ${String(term.op)}`);
    }
    if (term.value !== null && typeof term.value !== 'string' && typeof term.value !== 'number') {
      throw bad('condition value must be text, a number or null');
    }
    return cleanTerm(term as unknown as Term);
  });
  const actions = raw.actions.map((action: unknown): Action => {
    if (!isRecord(action)) {
      throw bad('action is not an object');
    }
    if (!(ACTION_TYPES as readonly unknown[]).includes(action.type)) {
      throw bad(`unknown action ${String(action.type)}`);
    }
    if (
      action.value !== undefined &&
      typeof action.value !== 'string' &&
      typeof action.value !== 'number'
    ) {
      throw bad('action value must be text or a number');
    }
    if (action.folder !== undefined) {
      if (
        !isRecord(action.folder) ||
        typeof action.folder.accountId !== 'string' ||
        typeof action.folder.path !== 'string'
      ) {
        throw bad('action folder needs accountId and path');
      }
    }
    return cleanAction(action as unknown as Action);
  });
  const triggers = isRecord(raw.triggers) ? raw.triggers : {};
  const incoming = triggers.incoming;
  return {
    name: raw.name.trim(),
    enabled: raw.enabled !== false,
    match: raw.match,
    terms,
    actions,
    triggers: {
      manual: triggers.manual !== false,
      incoming: incoming === 'off' || incoming === 'afterJunk' ? incoming : 'beforeJunk',
      archive: triggers.archive === true,
      afterSend: triggers.afterSend === true,
      periodic: triggers.periodic === true,
    },
    lock: null,
  };
}

/**
 * Reads an export. A file with several accounts yields the rules of the
 * account named in `prefer` (by id, then by name), or of its only account.
 */
export function parseExport(text: string, prefer?: { id: string; name: string }): ExportFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('notJson');
  }
  if (isRecord(data) && data.format === EXPORT_SET_FORMAT) {
    if (typeof data.version !== 'number' || !Array.isArray(data.accounts)) {
      throw new ImportError('wrongFormat');
    }
    if (data.version > EXPORT_VERSION) {
      throw new ImportError('newerVersion', String(data.version));
    }
    const entries = data.accounts.filter(isRecord);
    const accountOf = (entry: Record<string, unknown>): Record<string, unknown> =>
      isRecord(entry.account) ? entry.account : {};
    const chosen =
      entries.find((entry) => prefer && accountOf(entry).id === prefer.id) ??
      entries.find((entry) => prefer && accountOf(entry).name === prefer.name) ??
      (entries.length === 1 ? entries[0] : undefined);
    if (!chosen) {
      throw new ImportError('noAccountMatch');
    }
    data = chosen;
  }
  if (!isRecord(data) || data.format !== EXPORT_FORMAT || !Array.isArray(data.rules)) {
    throw new ImportError('wrongFormat');
  }
  if (typeof data.version !== 'number') {
    throw new ImportError('wrongFormat');
  }
  if (data.version > EXPORT_VERSION) {
    throw new ImportError('newerVersion', String(data.version));
  }
  const account = isRecord(data.account) ? data.account : {};
  return {
    format: EXPORT_FORMAT,
    version: data.version,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    account: { id: String(account.id ?? ''), name: String(account.name ?? '') },
    rules: data.rules.map(parseRule),
  };
}

/**
 * Points folder actions at the account the rules are imported into, when
 * they pointed at the account they were exported from. `exists` tells
 * whether a path is present there; missing folders are flagged, not dropped.
 */
export function retargetFolders(
  rules: Rule[],
  fromAccountId: string,
  toAccountId: string,
  exists: (accountId: string, path: string) => boolean
): Rule[] {
  return rules.map((rule) => ({
    ...rule,
    actions: rule.actions.map((action) => {
      if (!action.folder) {
        return action;
      }
      const accountId =
        action.folder.accountId === fromAccountId ? toAccountId : action.folder.accountId;
      const present = exists(accountId, action.folder.path);
      return {
        ...action,
        folder: {
          accountId,
          path: action.folder.path,
          name: action.folder.name,
          // The native URI belongs to the old account.
          uri: accountId === action.folder.accountId ? action.folder.uri : undefined,
          missing: !present,
        },
      };
    }),
  }));
}
