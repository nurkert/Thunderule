/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Thunderule experiment API (privileged parent script).
 *
 * Thunderbird has no WebExtension API for message filters, so this file is
 * the one place where Thunderule talks to the native filter service. It
 * translates between nsIMsgFilter objects and the plain JSON rule model
 * documented in src/shared/model.ts, and it never opens a network
 * connection.
 *
 * Everything that changes the filter file goes through `mutate()`, which
 * takes a backup of msgFilterRules.dat before the first write of a session.
 */

"use strict";

var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
var { ExtensionUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionUtils.sys.mjs"
);

var { ExtensionError } = ExtensionUtils;

const A = Ci.nsMsgSearchAttrib;
const O = Ci.nsMsgSearchOp;
const FA = Ci.nsMsgFilterAction;
const FT = Ci.nsMsgFilterType;
const FLAGS = Ci.nsMsgMessageFlags;

const BACKUP_DIR = "thunderule-backups";
const MAX_BACKUPS = 20;
const MAX_CUSTOM_HEADERS = 50;
const YIELD_EVERY_MS = 12;

/** JSON field name -> nsMsgSearchAttrib */
const FIELD_TO_ATTRIB = {
  subject: A.Subject,
  from: A.Sender,
  body: A.Body,
  date: A.Date,
  priority: A.Priority,
  status: A.MsgStatus,
  to: A.To,
  cc: A.CC,
  toOrCc: A.ToOrCC,
  allAddresses: A.AllAddresses,
  ageInDays: A.AgeInDays,
  size: A.Size,
  tag: A.Keywords,
  hasAttachment: A.HasAttachmentStatus,
  junkStatus: A.JunkStatus,
  junkPercent: A.JunkPercent,
  junkScoreOrigin: A.JunkScoreOrigin,
};
const ATTRIB_TO_FIELD = new Map(Object.entries(FIELD_TO_ATTRIB).map(([k, v]) => [v, k]));

/** JSON operator name -> nsMsgSearchOp */
const OP_TO_NATIVE = {
  contains: O.Contains,
  notContains: O.DoesntContain,
  is: O.Is,
  isNot: O.Isnt,
  isEmpty: O.IsEmpty,
  isNotEmpty: O.IsntEmpty,
  before: O.IsBefore,
  after: O.IsAfter,
  higherThan: O.IsHigherThan,
  lowerThan: O.IsLowerThan,
  beginsWith: O.BeginsWith,
  endsWith: O.EndsWith,
  greaterThan: O.IsGreaterThan,
  lessThan: O.IsLessThan,
  inAddressBook: O.IsInAB,
  notInAddressBook: O.IsntInAB,
  matches: O.Matches,
  notMatches: O.DoesntMatch,
};
const NATIVE_TO_OP = new Map(Object.entries(OP_TO_NATIVE).map(([k, v]) => [v, k]));

/** JSON action type -> nsMsgFilterAction */
const ACTION_TO_NATIVE = {
  move: FA.MoveToFolder,
  copy: FA.CopyToFolder,
  priority: FA.ChangePriority,
  delete: FA.Delete,
  markRead: FA.MarkRead,
  markUnread: FA.MarkUnread,
  star: FA.MarkFlagged,
  tag: FA.AddTag,
  ignoreThread: FA.KillThread,
  ignoreSubthread: FA.KillSubthread,
  watchThread: FA.WatchThread,
  reply: FA.Reply,
  forward: FA.Forward,
  stop: FA.StopExecution,
  junkScore: FA.JunkScore,
  deleteFromPop: FA.DeleteFromPop3Server,
  leaveOnPop: FA.LeaveOnPop3Server,
  fetchBodyFromPop: FA.FetchBodyFromPop3Server,
  custom: FA.Custom,
};
const NATIVE_TO_ACTION = new Map(Object.entries(ACTION_TO_NATIVE).map(([k, v]) => [v, k]));

const PRIORITY = {
  lowest: Ci.nsMsgPriority.lowest,
  low: Ci.nsMsgPriority.low,
  normal: Ci.nsMsgPriority.normal,
  high: Ci.nsMsgPriority.high,
  highest: Ci.nsMsgPriority.highest,
};
const PRIORITY_NAME = new Map(Object.entries(PRIORITY).map(([k, v]) => [v, k]));

const STATUS = {
  read: FLAGS.Read,
  replied: FLAGS.Replied,
  starred: FLAGS.Marked,
  forwarded: FLAGS.Forwarded,
  new: FLAGS.New,
};
const STATUS_NAME = new Map(Object.entries(STATUS).map(([k, v]) => [v, k]));

const JUNK = 2; // nsIJunkMailPlugin.JUNK
const NOT_JUNK = 1; // nsIJunkMailPlugin.GOOD

function fail(code, detail) {
  return new ExtensionError(detail ? `${code}: ${detail}` : code);
}

function msgWindow() {
  return Services.wm.getMostRecentWindow("mail:3pane")?.msgWindow ?? null;
}

/** Lets the UI thread breathe during long loops. */
function createYielder() {
  let last = Date.now();
  return async function maybeYield() {
    if (Date.now() - last < YIELD_EVERY_MS) {
      return;
    }
    await new Promise(resolve => Services.tm.dispatchToMainThread(resolve));
    last = Date.now();
  };
}

function isCustomHeaderAttrib(attrib) {
  return attrib > A.OtherHeader && attrib < A.kNumMsgSearchAttributes;
}

function readCustomHeaders() {
  return Services.prefs
    .getCharPref("mailnews.customHeaders", "")
    .split(":")
    .map(h => h.trim())
    .filter(Boolean);
}

/**
 * Thunderbird resolves custom header terms through the mailnews.customHeaders
 * pref, and its own filter editor only knows headers listed there. Register
 * the header so native dialog and Thunderule agree on what a term means.
 */
function ensureCustomHeader(name) {
  const wanted = String(name).trim().replace(/:$/, "");
  if (!/^[\x21-\x39\x3b-\x7e]+$/.test(wanted)) {
    throw fail("INVALID_HEADER", wanted);
  }
  const headers = readCustomHeaders();
  let index = headers.findIndex(h => h.toLowerCase() == wanted.toLowerCase());
  if (index < 0) {
    if (headers.length >= MAX_CUSTOM_HEADERS) {
      throw fail("TOO_MANY_HEADERS");
    }
    headers.push(wanted);
    Services.prefs.setCharPref("mailnews.customHeaders", headers.join(": "));
    index = headers.length - 1;
  }
  return { attrib: A.OtherHeader + 1 + index, name: headers[index] };
}

function toIsoDate(prTime) {
  const d = new Date(prTime / 1000);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fromIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) {
    throw fail("INVALID_DATE", String(value));
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime() * 1000;
}

// ---------------------------------------------------------------------------
// nsIMsgFilter -> JSON
// ---------------------------------------------------------------------------

function readTerm(term) {
  const out = { field: "unknown", op: NATIVE_TO_OP.get(term.op) ?? "unknown", value: null };
  const attrib = term.attrib;
  const value = term.value;

  if (attrib == A.Custom) {
    out.field = "custom";
    out.customId = term.customId;
    out.value = value.str;
    return out;
  }
  if (isCustomHeaderAttrib(attrib)) {
    out.field = "header";
    // Thunderbird stores the name in lower case; show it the way it was registered.
    const stored = term.arbitraryHeader;
    out.header = readCustomHeaders().find(h => h.toLowerCase() == stored.toLowerCase()) ?? stored;
    out.value = value.str;
    return out;
  }

  const field = ATTRIB_TO_FIELD.get(attrib);
  if (!field) {
    out.rawAttrib = attrib;
    return out;
  }
  out.field = field;
  if (term.op == O.IsEmpty || term.op == O.IsntEmpty) {
    return out;
  }
  switch (field) {
    case "date":
      out.value = toIsoDate(value.date);
      break;
    case "priority":
      out.value = PRIORITY_NAME.get(value.priority) ?? "normal";
      break;
    case "status":
      out.value = STATUS_NAME.get(value.status) ?? "read";
      break;
    case "ageInDays":
      out.value = value.age;
      break;
    case "size":
      out.value = value.size;
      break;
    case "junkPercent":
      out.value = value.junkPercent;
      break;
    case "junkStatus":
      out.value = value.junkStatus == JUNK ? "junk" : "notJunk";
      break;
    case "hasAttachment":
      break;
    default:
      out.value = value.str;
  }
  return out;
}

function readTerms(filter) {
  const native = filter.searchTerms;
  if (native.length && native[0].matchAll) {
    return { match: "everything", terms: [], lock: null };
  }
  const terms = native.map(readTerm);
  let lock = null;
  if (native.some(t => t.beginsGrouping || t.endsGrouping)) {
    lock = "grouping";
  } else if (terms.some(t => t.field == "unknown" || t.op == "unknown")) {
    lock = "unknownTerm";
  }
  // Thunderbird's own editor reads the connective from the second term.
  let match = "all";
  if (native.length > 1) {
    const and = native[1].booleanAnd;
    match = and ? "all" : "any";
    if (native.slice(1).some(t => t.booleanAnd != and)) {
      // Mixed "and"/"or" in one filter stays locked on purpose: Thunderbird's
      // search and its filter engine evaluate such a chain differently
      // (verified on Thunderbird 153), so no preview could be trusted.
      // Thunderule expresses alternatives as several plain filters instead.
      lock = lock ?? "mixedBoolean";
    }
  }
  return { match, terms, lock };
}

function readFolderRef(extension, uri) {
  const ref = { uri, accountId: "", path: "", name: "", missing: true };
  if (!uri) {
    return ref;
  }
  try {
    const folder = MailUtils.getExistingFolder(uri);
    if (folder) {
      const converted = extension.folderManager.convert(folder);
      ref.accountId = converted.accountId;
      ref.path = converted.path;
      ref.name = converted.name;
      ref.missing = false;
    }
  } catch (e) {
    // Keep the raw URI; the UI flags the rule as broken.
  }
  if (ref.missing) {
    try {
      ref.name = decodeURIComponent(uri.replace(/^.*\//, ""));
    } catch (e) {
      ref.name = uri;
    }
  }
  return ref;
}

function readAction(extension, action) {
  const type = NATIVE_TO_ACTION.get(action.type);
  if (!type) {
    return { type: "unknown", rawType: action.type };
  }
  const out = { type };
  switch (type) {
    case "move":
    case "copy":
      out.folder = readFolderRef(extension, action.targetFolderUri);
      break;
    case "priority":
      out.value = PRIORITY_NAME.get(action.priority) ?? "normal";
      break;
    case "junkScore":
      out.value = action.junkScore;
      break;
    case "tag":
    case "forward":
    case "reply":
      out.value = action.strValue;
      break;
    case "custom":
      out.customId = action.customId;
      out.value = action.strValue;
      break;
  }
  return out;
}

function readTriggers(type) {
  let incoming = "off";
  if (type & FT.PostPlugin) {
    incoming = "afterJunk";
  } else if (type & FT.Incoming) {
    incoming = "beforeJunk";
  }
  return {
    manual: !!(type & FT.Manual),
    incoming,
    archive: !!(type & FT.Archive),
    afterSend: !!(type & FT.PostOutgoing),
    periodic: !!(type & FT.Periodic),
  };
}

function readRule(extension, filter, index, accountId) {
  const rule = {
    accountId,
    index,
    name: filter.filterName,
    enabled: filter.enabled,
    temporary: filter.temporary,
    match: "all",
    terms: [],
    actions: [],
    triggers: readTriggers(filter.filterType),
    lock: null,
  };
  if (filter.unparseable) {
    rule.lock = "unparseable";
    return rule;
  }
  try {
    const { match, terms, lock } = readTerms(filter);
    rule.match = match;
    rule.terms = terms;
    rule.lock = lock;
    const actions = [];
    for (let i = 0; i < filter.actionCount; i++) {
      actions.push(readAction(extension, filter.getActionAt(i)));
    }
    rule.actions = actions;
    if (actions.some(a => a.type == "unknown")) {
      rule.lock = rule.lock ?? "unknownAction";
    }
  } catch (e) {
    console.error("Thunderule: cannot read filter", filter.filterName, e);
    rule.lock = "unparseable";
  }
  return rule;
}

// ---------------------------------------------------------------------------
// JSON -> nsIMsgFilter
// ---------------------------------------------------------------------------

function writeTerm(filter, term, booleanAnd) {
  const native = filter.createTerm();
  let attrib;
  if (term.field == "header") {
    const header = ensureCustomHeader(term.header);
    attrib = header.attrib;
    native.attrib = attrib;
    native.arbitraryHeader = header.name;
  } else if (term.field == "custom") {
    attrib = A.Custom;
    native.attrib = attrib;
    native.customId = term.customId;
  } else {
    attrib = FIELD_TO_ATTRIB[term.field];
    if (attrib === undefined) {
      throw fail("INVALID_TERM", `field ${term.field}`);
    }
    native.attrib = attrib;
  }

  const op = OP_TO_NATIVE[term.op];
  if (op === undefined) {
    throw fail("INVALID_TERM", `operator ${term.op}`);
  }
  native.op = op;
  native.booleanAnd = booleanAnd;

  const value = native.value;
  value.attrib = attrib;
  const raw = term.value;
  if (op == O.IsEmpty || op == O.IsntEmpty) {
    value.str = "";
  } else {
    switch (term.field) {
      case "date":
        value.date = fromIsoDate(raw);
        break;
      case "priority":
        if (!(raw in PRIORITY)) {
          throw fail("INVALID_TERM", `priority ${raw}`);
        }
        value.priority = PRIORITY[raw];
        break;
      case "status":
        if (!(raw in STATUS)) {
          throw fail("INVALID_TERM", `status ${raw}`);
        }
        value.status = STATUS[raw];
        break;
      case "ageInDays":
        value.age = Number(raw) || 0;
        break;
      case "size":
        value.size = Number(raw) || 0;
        break;
      case "junkPercent":
        value.junkPercent = Number(raw) || 0;
        break;
      case "junkStatus":
        value.junkStatus = raw == "junk" ? JUNK : NOT_JUNK;
        break;
      case "hasAttachment":
        value.status = FLAGS.Attachment;
        break;
      default:
        value.str = raw == null ? "" : String(raw);
    }
  }
  native.value = value;
  return native;
}

function writeTerms(filter, rule) {
  if (rule.match == "everything") {
    const term = filter.createTerm();
    term.attrib = A.Subject;
    term.op = O.Contains;
    term.booleanAnd = true;
    const value = term.value;
    value.attrib = A.Subject;
    value.str = "";
    term.value = value;
    term.matchAll = true;
    filter.searchTerms = [term];
    return;
  }
  if (!Array.isArray(rule.terms) || !rule.terms.length) {
    throw fail("NO_TERMS");
  }
  if (rule.match == "blocks") {
    // Alternatives are split into several filters before they get here.
    throw fail("INVALID_TERM", "alternatives must be saved as separate filters");
  }
  const and = rule.match != "any";
  filter.searchTerms = rule.terms.map(t => writeTerm(filter, t, and));
}

function resolveFolder(extension, ref) {
  if (!ref) {
    throw fail("FOLDER_MISSING");
  }
  if (ref.accountId && ref.path) {
    try {
      const folder = extension.folderManager.get(ref.accountId, ref.path);
      if (folder) {
        return folder;
      }
    } catch (e) {
      // Fall through to the URI.
    }
  }
  if (ref.uri) {
    const folder = MailUtils.getExistingFolder(ref.uri);
    if (folder) {
      return folder;
    }
  }
  throw fail("FOLDER_MISSING", ref.path || ref.uri || "");
}

function writeAction(extension, filter, action) {
  const type = ACTION_TO_NATIVE[action.type];
  if (type === undefined) {
    throw fail("INVALID_ACTION", String(action.type));
  }
  const native = filter.createAction();
  native.type = type;
  switch (action.type) {
    case "move":
    case "copy": {
      // A rule may keep pointing at a folder that no longer exists; only
      // refuse when there is no target at all.
      let uri = action.folder?.uri;
      if (action.folder?.accountId && action.folder?.path) {
        uri = resolveFolder(extension, action.folder).URI;
      }
      if (!uri) {
        throw fail("FOLDER_MISSING");
      }
      native.targetFolderUri = uri;
      break;
    }
    case "priority":
      if (!(action.value in PRIORITY)) {
        throw fail("INVALID_ACTION", `priority ${action.value}`);
      }
      native.priority = PRIORITY[action.value];
      break;
    case "junkScore":
      native.junkScore = Number(action.value) >= 50 ? 100 : 0;
      break;
    case "tag":
    case "forward":
    case "reply":
      if (!action.value) {
        throw fail("INVALID_ACTION", `${action.type} needs a value`);
      }
      native.strValue = String(action.value);
      break;
    case "custom":
      native.customId = action.customId;
      native.strValue = action.value == null ? "" : String(action.value);
      break;
  }
  filter.appendAction(native);
}

function writeTriggers(triggers, server) {
  const isNews = server.filterScope == Ci.nsMsgSearchScope.newsFilter;
  let type = FT.None;
  if (triggers?.manual) {
    type |= FT.Manual;
  }
  if (triggers?.incoming == "afterJunk") {
    type |= FT.PostPlugin;
  } else if (triggers?.incoming == "beforeJunk") {
    type |= isNews ? FT.NewsRule : FT.InboxRule;
  }
  if (triggers?.archive) {
    type |= FT.Archive;
  }
  if (triggers?.afterSend) {
    type |= FT.PostOutgoing;
  }
  if (triggers?.periodic) {
    type |= FT.Periodic;
  }
  return type == FT.None ? FT.Manual : type;
}

function copyTerms(from, to) {
  const copies = [];
  for (const term of from.searchTerms) {
    const copy = to.createTerm();
    copy.attrib = term.attrib;
    copy.op = term.op;
    copy.booleanAnd = term.booleanAnd;
    copy.beginsGrouping = term.beginsGrouping;
    copy.endsGrouping = term.endsGrouping;
    copy.matchAll = term.matchAll;
    if (isCustomHeaderAttrib(term.attrib)) {
      copy.arbitraryHeader = term.arbitraryHeader;
    }
    if (term.attrib == A.Custom) {
      copy.customId = term.customId;
    }
    copy.value = term.value;
    copies.push(copy);
  }
  to.searchTerms = copies;
}

/**
 * Fills a native filter from a JSON rule.
 *
 * @param {object} options
 * @param {nsIMsgFilter} [options.termSource] - For locked rules: the filter
 *   whose conditions must be kept as they are, because the JSON model cannot
 *   express them.
 */
function writeRule(extension, filter, rule, server, { termSource } = {}) {
  const name = String(rule.name ?? "").trim();
  if (!name) {
    throw fail("NO_NAME");
  }
  filter.filterName = name;
  filter.enabled = !!rule.enabled;
  filter.filterType = writeTriggers(rule.triggers, server);

  if (rule.lock) {
    if (termSource && termSource != filter) {
      copyTerms(termSource, filter);
    }
  } else {
    writeTerms(filter, rule);
  }

  if (rule.lock == "unknownAction" || rule.lock == "unparseable") {
    if (termSource && termSource != filter) {
      filter.clearActionList();
      for (let i = 0; i < termSource.actionCount; i++) {
        filter.appendAction(termSource.getActionAt(i));
      }
    }
    return;
  }
  if (!Array.isArray(rule.actions) || !rule.actions.length) {
    throw fail("NO_ACTIONS");
  }
  filter.clearActionList();
  for (const action of rule.actions) {
    writeAction(extension, filter, action);
  }
}

// ---------------------------------------------------------------------------
// Filter log
// ---------------------------------------------------------------------------

let gLogPatterns = null;
const BIDI_ISOLATES = /[\u2066-\u2069]/g;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Turns a localized printf template into a regular expression. */
function templateToRegExp(template) {
  const order = [];
  const source = escapeRegExp(template).replace(/%(?:(\d+)\\\$)?S/g, (_all, position) => {
    order.push(position ? Number(position) - 1 : order.length);
    return "([\\s\\S]*?)";
  });
  return { regexp: new RegExp(`^${source}$`), order };
}

function matchTemplate(pattern, text) {
  const match = pattern.regexp.exec(text);
  if (!match) {
    return null;
  }
  const values = [];
  pattern.order.forEach((position, i) => {
    values[position] = match[i + 1];
  });
  return values;
}

const LOG_ACTION_IDS = {
  "filter-action-log-priority": "priority",
  "filter-action-log-deleted": "delete",
  "filter-action-log-read": "markRead",
  "filter-action-log-unread": "markUnread",
  "filter-action-log-kill": "ignoreThread",
  "filter-action-log-ignore-subthread": "ignoreSubthread",
  "filter-action-log-watch": "watchThread",
  "filter-action-log-starred": "star",
  "filter-action-log-replied": "reply",
  "filter-action-log-forwarded": "forward",
  "filter-action-log-stop": "stop",
  "filter-action-log-spam": "junkScore",
  "filter-action-log-tagged": "tag",
  "filter-action-log-pop3-delete": "deleteFromPop",
  "filter-action-log-pop3-leave": "leaveOnPop",
  "filter-action-log-pop3-fetch": "fetchBodyFromPop",
};

/**
 * Thunderbird writes its filter log in the application language. Rebuild the
 * patterns from the same localization file instead of guessing the wording.
 */
function logPatterns() {
  if (gLogPatterns) {
    return gLogPatterns;
  }
  let l10n = null;
  try {
    const L10n = globalThis.Localization ?? Cu.getGlobalForObject(Services).Localization;
    l10n = new L10n(["messenger/filterEditor.ftl"], true);
  } catch (e) {
    console.warn("Thunderule: filter log strings unavailable, assuming English", e);
  }
  const format = (id, args) => {
    try {
      return l10n?.formatValueSync(id, args)?.replace(BIDI_ISOLATES, "").trim() || null;
    } catch (e) {
      return null;
    }
  };
  // Format each message with numbered placeholders and turn the result into a template.
  const template = (id, names, fallback) => {
    const args = {};
    names.forEach((name, i) => {
      args[name] = `%${i + 1}$S`;
    });
    return templateToRegExp(format(id, args) ?? fallback);
  };
  const actions = new Map();
  for (const [id, type] of Object.entries(LOG_ACTION_IDS)) {
    const label = format(id);
    if (label) {
      actions.set(label, type);
    }
  }
  gLogPatterns = {
    line: template("filter-log-line", ["timestamp", "message"], "[%1$S] %2$S"),
    detect: template(
      "filter-log-match-summary",
      ["filterName", "author", "subject", "date"],
      'Applied filter "%1$S" to message from %2$S - %3$S at %4$S'
    ),
    move: template("moved-message-log", ["id", "folder"], "moved message id = %1$S to %2$S"),
    copy: template("copied-message-log", ["id", "folder"], "copied message id = %1$S to %2$S"),
    actions,
  };
  return gLogPatterns;
}

function unescapeHtml(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

let gDateOrder = null;

/**
 * The log stamps entries with a locale formatted date. Learn the field order
 * of the application locale once and read the numbers back in that order.
 */
function parseLogTimestamp(raw) {
  if (!gDateOrder) {
    const parts = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(new Date(2001, 1, 3));
    gDateOrder = parts.filter(p => ["year", "month", "day"].includes(p.type)).map(p => p.type);
  }
  const numbers = raw.match(/\d+/g);
  if (!numbers || numbers.length < 5) {
    return null;
  }
  const fields = {};
  gDateOrder.forEach((type, i) => {
    fields[type] = Number(numbers[i]);
  });
  let [hour, minute, second] = numbers.slice(3, 6).map(Number);
  if (/\bpm\b|p\.m\./i.test(raw) && hour < 12) {
    hour += 12;
  } else if (/\bam\b|a\.m\./i.test(raw) && hour == 12) {
    hour = 0;
  }
  if (fields.year < 100) {
    fields.year += 2000;
  }
  const date = new Date(fields.year, fields.month - 1, fields.day, hour, minute, second || 0);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function parseLog(extension, html, { since = 0, limit = 2000 } = {}) {
  const patterns = logPatterns();
  const entries = [];
  const blocks = html.split(/<p>\s*/).slice(1);
  for (let i = blocks.length - 1; i >= 0 && entries.length < limit; i--) {
    const text = unescapeHtml(blocks[i].replace(/<\/p>[\s\S]*$/, ""))
      .replace(BIDI_ISOLATES, "")
      .trim();
    if (!text) {
      continue;
    }
    const [head, ...rest] = text.split("\n");
    const stamped = matchTemplate(patterns.line, head);
    const rawTime = stamped ? stamped[0] : "";
    const body = stamped ? stamped[1] : head;
    const detected = matchTemplate(patterns.detect, body);
    if (!detected) {
      continue;
    }
    const time = parseLogTimestamp(rawTime);
    if (time != null && time < since) {
      break;
    }
    const entry = {
      time,
      rawTime,
      rule: detected[0],
      author: detected[1],
      subject: detected[2],
      messageDate: detected[3],
      action: "unknown",
      detail: rest.join(" ").trim(),
    };
    const actionLine = rest[0]?.trim() ?? "";
    const moved = matchTemplate(patterns.move, actionLine);
    const copied = moved ? null : matchTemplate(patterns.copy, actionLine);
    if (moved || copied) {
      const values = moved ?? copied;
      entry.action = moved ? "move" : "copy";
      entry.messageId = values[0];
      entry.folder = readFolderRef(extension, values[1]);
    } else if (patterns.actions.has(actionLine)) {
      entry.action = patterns.actions.get(actionLine);
    }
    entries.push(entry);
  }
  return entries;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

var thunderule = class extends ExtensionCommon.ExtensionAPI {
  onShutdown(isAppShutdown) {
    if (isAppShutdown) {
      return;
    }
    // Make sure a later version of this file is not served from the cache.
    Services.obs.notifyObservers(null, "startupcache-invalidate");
  }

  getAPI(context) {
    const { extension } = context;
    const progressListeners = new Set();
    const previews = new Map();
    const backedUp = new Set();

    function progress(data) {
      for (const fire of progressListeners) {
        fire.async(data);
      }
    }

    function getServer(accountId) {
      const account = MailServices.accounts.getAccount(accountId);
      if (!account?.incomingServer) {
        throw fail("NO_ACCOUNT", accountId);
      }
      return account.incomingServer;
    }

    function getList(accountId) {
      const server = getServer(accountId);
      if (!server.canHaveFilters) {
        throw fail("NO_FILTERS", accountId);
      }
      return { server, list: server.rootFolder.getEditableFilterList(msgWindow()) };
    }

    function getFolder(ref) {
      const folder = resolveFolder(extension, ref);
      if (folder.isServer) {
        throw fail("FOLDER_MISSING", "account root");
      }
      return folder;
    }

    function listRules(accountId) {
      const { list } = getList(accountId);
      const rules = [];
      for (let i = 0; i < list.filterCount; i++) {
        rules.push(readRule(extension, list.getFilterAt(i), i, accountId));
      }
      return { accountId, rules, logging: list.loggingEnabled };
    }

    /** Finds the filter a target points at and refuses stale references. */
    function locate(list, target) {
      const index = target?.index;
      if (!Number.isInteger(index) || index < 0 || index >= list.filterCount) {
        throw fail("STALE", "index out of range");
      }
      const filter = list.getFilterAt(index);
      if (target.name != null && filter.filterName != target.name) {
        throw fail("STALE", `expected "${target.name}", found "${filter.filterName}"`);
      }
      return filter;
    }

    function backupDir(accountId) {
      return PathUtils.join(PathUtils.profileDir, BACKUP_DIR, accountId);
    }

    async function backup(accountId, list, { force = false } = {}) {
      if (!force && backedUp.has(accountId)) {
        return null;
      }
      const file = list.defaultFile;
      if (!file?.exists()) {
        // Nothing to lose yet; try again before the next write.
        return null;
      }
      backedUp.add(accountId);
      const dir = backupDir(accountId);
      await IOUtils.makeDirectory(dir, { createAncestors: true });
      const stamp = new Date().toISOString().replace(/[-:.]/g, "").replace(/Z$/, "");
      let name = `msgFilterRules-${stamp}.dat`;
      let destination = PathUtils.join(dir, name);
      for (let n = 2; await IOUtils.exists(destination); n++) {
        name = `msgFilterRules-${stamp}_${n}.dat`;
        destination = PathUtils.join(dir, name);
      }
      await IOUtils.copy(file.path, destination);
      const names = (await IOUtils.getChildren(dir))
        .map(p => PathUtils.filename(p))
        .filter(n => /^msgFilterRules-.*\.dat$/.test(n))
        .sort();
      for (const old of names.slice(0, Math.max(0, names.length - MAX_BACKUPS))) {
        await IOUtils.remove(PathUtils.join(dir, old));
      }
      return name;
    }

    /** Runs a change against the filter list, with a backup before the first write. */
    async function mutate(accountId, change) {
      const { server, list } = getList(accountId);
      await backup(accountId, list);
      change(list, server);
      list.saveToDefaultFile();
      return listRules(accountId);
    }

    function assertUniqueName(list, name, self) {
      for (let i = 0; i < list.filterCount; i++) {
        const other = list.getFilterAt(i);
        if (other != self && other.filterName == name) {
          throw fail("DUPLICATE_NAME", name);
        }
      }
    }

    /** Builds a throw-away filter for previews and one-off runs. */
    function buildTempFilter(tempList, rule, server, liveList) {
      const filter = tempList.createFilter(rule.name || "Thunderule");
      let termSource = null;
      if (rule.lock) {
        if (!liveList || !Number.isInteger(rule.index)) {
          throw fail("LOCKED");
        }
        termSource = locate(liveList, { index: rule.index, name: rule.originalName ?? rule.name });
      }
      writeRule(
        extension,
        filter,
        { ...rule, name: rule.name || "Thunderule", enabled: true },
        server,
        { termSource }
      );
      return filter;
    }

    function searchFolder(folder, terms, token) {
      return new Promise((resolve, reject) => {
        const hits = [];
        const session = Cc["@mozilla.org/messenger/searchSession;1"].createInstance(
          Ci.nsIMsgSearchSession
        );
        let settled = false;
        const finish = error => {
          if (settled) {
            return;
          }
          settled = true;
          token.abort = null;
          try {
            session.unregisterListener(listener);
          } catch (e) {
            // Already gone.
          }
          if (error) {
            reject(error);
          } else {
            resolve(hits);
          }
        };
        const listener = {
          QueryInterface: ChromeUtils.generateQI(["nsIMsgSearchNotify"]),
          onNewSearch() {},
          onSearchHit(hdr) {
            hits.push(hdr);
          },
          onSearchDone(status) {
            finish(Components.isSuccessCode(status) ? null : fail("SEARCH_FAILED", String(status)));
          },
        };
        try {
          session.addScopeTerm(Ci.nsMsgSearchScope.offlineMail, folder);
          for (const term of terms) {
            session.appendTerm(term);
          }
          session.registerListener(listener, Ci.nsIMsgSearchSession.allNotifications);
          token.abort = () => {
            try {
              session.interruptSearch();
            } catch (e) {
              // Nothing to interrupt.
            }
            finish(null);
          };
          session.search(null);
        } catch (e) {
          finish(fail("SEARCH_FAILED", e.message ?? String(e)));
        }
      });
    }

    function convertMessage(hdr, folderInfo) {
      const converted = extension.messageManager.convert(hdr, { skipFolder: true });
      return {
        id: converted.id,
        date: converted.date.getTime(),
        author: converted.author,
        subject: converted.subject,
        read: converted.read,
        flagged: converted.flagged,
        size: converted.size,
        tags: converted.tags,
        headerMessageId: converted.headerMessageId,
        folder: folderInfo,
      };
    }

    function folderInfoOf(folder) {
      const converted = extension.folderManager.convert(folder);
      return { accountId: converted.accountId, path: converted.path, name: converted.name };
    }

    async function preview(request) {
      const channel = String(request.channel ?? "default");
      previews.get(channel)?.cancel();
      const token = {
        cancelled: false,
        abort: null,
        cancel() {
          this.cancelled = true;
          this.abort?.();
        },
      };
      previews.set(channel, token);

      const limit = Math.max(0, request.limit ?? 200);
      const watch = (request.watch ?? []).map(w => String(w).toLowerCase()).filter(Boolean);
      const result = {
        channel,
        cancelled: false,
        scanned: 0,
        matched: 0,
        watched: 0,
        messages: [],
        truncated: false,
        warnings: [],
        folders: [],
      };
      if (request.collectIds) {
        result.ids = [];
      }

      try {
        const { server, list } = getList(request.accountId);
        const tempList = MailServices.filters.getTempFilterList(server.rootFolder);
        const filter = buildTempFilter(tempList, request.rule, server, list);
        const terms = filter.searchTerms;
        const everything = terms.length > 0 && terms[0].matchAll;
        const needsBody = terms.some(t => t.attrib == A.Body);
        const needsHeader = terms.some(t => isCustomHeaderAttrib(t.attrib));
        const maybeYield = createYielder();
        const all = [];

        const folders = (request.folders ?? []).map(getFolder);
        for (let i = 0; i < folders.length; i++) {
          if (token.cancelled) {
            break;
          }
          const folder = folders[i];
          const info = folderInfoOf(folder);
          const entry = { folder: info, total: 0, matched: 0 };
          result.folders.push(entry);
          progress({ channel, kind: "preview", done: i, total: folders.length });

          let hits = [];
          try {
            entry.total = folder.getTotalMessages(false);
            // Opening the database is what makes the folder searchable.
            void folder.msgDatabase;
            const offline =
              folder.server.type != "imap" || folder.getFlag(Ci.nsMsgFolderFlags.Offline);
            if (!offline && needsBody) {
              result.warnings.push({ code: "bodyNeedsOffline", folder: info });
            }
            if (!offline && needsHeader) {
              result.warnings.push({ code: "headerNeedsOffline", folder: info });
            }
            if (everything) {
              for (const hdr of folder.messages) {
                hits.push(hdr);
                await maybeYield();
                if (token.cancelled) {
                  break;
                }
              }
            } else {
              hits = await searchFolder(folder, terms, token);
            }
          } catch (e) {
            result.warnings.push({
              code: String(e.message).startsWith("SEARCH_FAILED")
                ? "searchFailed"
                : "folderUnavailable",
              folder: info,
              detail: e.message ?? String(e),
            });
            continue;
          }
          entry.matched = hits.length;
          result.scanned += entry.total;
          for (const hdr of hits) {
            all.push({ hdr, info, date: hdr.date });
          }
        }

        if (token.cancelled) {
          result.cancelled = true;
          return result;
        }

        all.sort((a, b) => b.date - a.date);
        result.matched = all.length;
        result.truncated = all.length > limit;
        for (let i = 0; i < all.length; i++) {
          const { hdr, info } = all[i];
          const watched = watch.length
            ? watch.some(w => hdr.author.toLowerCase().includes(w))
            : false;
          if (watched) {
            result.watched++;
          }
          if (result.ids) {
            // With the state before a run, the run can be taken back later.
            result.ids.push({
              id: hdr.messageId,
              folder: info.path,
              accountId: info.accountId,
              read: hdr.isRead,
              flagged: hdr.isFlagged,
              tags: hdr.getStringProperty("keywords").split(" ").filter(Boolean),
              priority: hdr.priority,
            });
          }
          if (i < limit || (watched && result.messages.length < limit + 50)) {
            const message = convertMessage(hdr, info);
            message.watched = watched;
            result.messages.push(message);
          }
          await maybeYield();
          if (token.cancelled) {
            result.cancelled = true;
            return result;
          }
        }
        return result;
      } finally {
        if (previews.get(channel) == token) {
          previews.delete(channel);
        }
      }
    }

    async function runRules(request) {
      const { server, list } = getList(request.accountId);
      const folders = (request.folders ?? []).map(getFolder);
      if (!folders.length) {
        throw fail("FOLDER_MISSING");
      }
      const tempList = MailServices.filters.getTempFilterList(folders[0]);
      tempList.loggingEnabled = list.loggingEnabled;
      if (list.loggingEnabled) {
        tempList.logStream = list.logStream;
      }
      (request.rules ?? []).forEach((rule, i) => {
        tempList.insertFilterAt(i, buildTempFilter(tempList, rule, server, list));
      });
      if (!tempList.filterCount) {
        throw fail("NO_RULES");
      }
      await new Promise((resolve, reject) => {
        MailServices.filters.applyFiltersToFolders(tempList, folders, msgWindow(), {
          QueryInterface: ChromeUtils.generateQI(["nsIMsgOperationListener"]),
          onStopOperation(status) {
            if (Components.isSuccessCode(status)) {
              resolve();
            } else {
              reject(fail("RUN_FAILED", String(status)));
            }
          },
        });
      });
      return { folders: folders.map(folderInfoOf) };
    }

    /**
     * Puts read state, star, tags and priority of messages back to what they
     * were before a run. Messages are addressed by Message-ID within a folder.
     */
    async function restoreMessages(request) {
      const folder = getFolder(request.folder);
      const database = folder.msgDatabase;
      let restored = 0;
      const apply = (ids, change) => {
        const headers = (ids ?? []).map(id => database.getMsgHdrForMessageID(id)).filter(Boolean);
        if (headers.length) {
          change(headers);
          restored += headers.length;
        }
      };
      apply(request.markUnread, headers => folder.markMessagesRead(headers, false));
      apply(request.markRead, headers => folder.markMessagesRead(headers, true));
      apply(request.unflag, headers => folder.markMessagesFlagged(headers, false));
      for (const [tag, ids] of Object.entries(request.removeTags ?? {})) {
        if (/^[^\s()]+$/.test(tag)) {
          apply(ids, headers => folder.removeKeywordsFromMessages(headers, tag));
        }
      }
      for (const [priority, ids] of Object.entries(request.priorities ?? {})) {
        const value = Number(priority);
        if (Number.isInteger(value) && value >= 0 && value <= 6) {
          apply(ids, headers => {
            for (const hdr of headers) {
              hdr.priority = value;
            }
          });
        }
      }
      return { restored };
    }

    /** Message templates a "reply with template" action can use, as Thunderbird lists them. */
    function listTemplates(server) {
      const identities = [...MailServices.accounts.getIdentitiesForServer(server)];
      if (!identities.length && MailServices.accounts.defaultAccount?.defaultIdentity) {
        identities.push(MailServices.accounts.defaultAccount.defaultIdentity);
      }
      const templates = [];
      const scanned = new Set();
      for (const identity of identities) {
        let folder = null;
        try {
          folder = MailUtils.getExistingFolder(identity.templatesFolderURI);
        } catch (e) {
          // No templates folder for this identity.
        }
        if (!folder || scanned.has(folder.URI)) {
          continue;
        }
        scanned.add(folder.URI);
        try {
          for (const hdr of folder.msgDatabase.enumerateMessages()) {
            const subject = hdr.mime2DecodedSubject;
            templates.push({
              // The exact value Thunderbird's own filter editor stores.
              uri: `${folder.URI}?messageId=${hdr.messageId}&subject=${subject}`,
              subject,
            });
          }
        } catch (e) {
          console.warn("Thunderule: cannot read templates folder", folder.URI, e);
        }
      }
      return templates;
    }

    async function undoMove(request) {
      const from = getFolder(request.from);
      const to = getFolder(request.to);
      const database = from.msgDatabase;
      const headers = [];
      let missing = 0;
      for (const id of request.messageIds ?? []) {
        const hdr = database.getMsgHdrForMessageID(id);
        if (hdr) {
          headers.push(hdr);
        } else {
          missing++;
        }
      }
      if (headers.length) {
        await new Promise((resolve, reject) => {
          MailServices.copy.copyMessages(
            from,
            headers,
            to,
            true,
            {
              QueryInterface: ChromeUtils.generateQI(["nsIMsgCopyServiceListener"]),
              onStartCopy() {},
              onProgress() {},
              setMessageKey() {},
              getMessageId() {
                return null;
              },
              onStopCopy(status) {
                if (Components.isSuccessCode(status)) {
                  resolve();
                } else {
                  reject(fail("UNDO_FAILED", String(status)));
                }
              },
            },
            msgWindow(),
            false
          );
        });
      }
      return { moved: headers.length, missing };
    }

    function explainMessage(request) {
      const hdr = extension.messageManager.get(request.messageId);
      if (!hdr?.folder) {
        throw fail("NO_MESSAGE");
      }
      const folder = hdr.folder;
      const server = folder.server;
      const account = MailServices.accounts.findAccountForServer(server);
      if (!account || !server.canHaveFilters) {
        throw fail("NO_FILTERS");
      }
      const list = server.rootFolder.getEditableFilterList(msgWindow());
      // The filter engine expects raw header lines separated by NUL bytes.
      let headers = "";
      for (const [name, values] of Object.entries(request.headers ?? {})) {
        for (const value of [].concat(values)) {
          headers += `${name}: ${String(value).replace(/\r?\n/g, " ")}\0`;
        }
      }
      const database = folder.msgDatabase;
      const matches = [];
      for (let i = 0; i < list.filterCount; i++) {
        const filter = list.getFilterAt(i);
        if (filter.unparseable) {
          continue;
        }
        let matched = false;
        let error = null;
        try {
          matched = filter.matchHdr(hdr, folder, database, headers);
        } catch (e) {
          error = e.message ?? String(e);
        }
        if (!matched && !error) {
          continue;
        }
        let terminal = false;
        for (let a = 0; a < filter.actionCount; a++) {
          const type = filter.getActionAt(a).type;
          if (type == FA.MoveToFolder || type == FA.Delete || type == FA.StopExecution) {
            terminal = true;
          }
        }
        matches.push({
          index: i,
          name: filter.filterName,
          enabled: filter.enabled,
          terminal,
          error,
        });
      }
      return { accountId: account.key, matches };
    }

    async function scanFolders(request) {
      const channel = String(request.channel ?? "scan");
      const top = Math.max(1, request.top ?? 300);
      const folders = (request.folders ?? []).map(getFolder);
      const senders = new Map();
      const tags = new Map();
      const maybeYield = createYielder();
      const result = { total: 0, unread: 0, senders: [], domains: [], tags: [], folders: [] };
      const expected = folders.reduce((sum, f) => sum + f.getTotalMessages(false), 0);
      const addressPattern = /<([^<>\s]+@[^<>\s]+)>|([^\s<>"',;:()]+@[^\s<>"',;:()]+)/;
      const tagPattern = /^\s*(?:(?:re|aw|fwd?|wg)\s*:\s*)*\[([^\]]{2,40})\]/i;
      let lastReport = 0;

      for (const folder of folders) {
        const info = folderInfoOf(folder);
        let count = 0;
        for (const hdr of folder.messages) {
          count++;
          result.total++;
          const unread = hdr.isRead ? 0 : 1;
          result.unread += unread;
          const date = hdr.date / 1000;

          const match = addressPattern.exec(hdr.author);
          const address = (match?.[1] ?? match?.[2] ?? "").toLowerCase();
          if (address) {
            let sender = senders.get(address);
            if (!sender) {
              sender = {
                address,
                sample: hdr,
                count: 0,
                unread: 0,
                oldest: date,
                newest: date,
                size: 0,
              };
              senders.set(address, sender);
            }
            sender.count++;
            sender.unread += unread;
            sender.size += hdr.messageSize;
            if (date < sender.oldest) {
              sender.oldest = date;
            }
            if (date > sender.newest) {
              sender.newest = date;
              sender.sample = hdr;
            }
          }

          const tagMatch = tagPattern.exec(hdr.mime2DecodedSubject);
          if (tagMatch) {
            const tag = tagMatch[1].trim();
            const key = tag.toLowerCase();
            let entry = tags.get(key);
            if (!entry) {
              entry = { tag, count: 0, unread: 0, oldest: date, newest: date };
              tags.set(key, entry);
            }
            entry.count++;
            entry.unread += unread;
            entry.oldest = Math.min(entry.oldest, date);
            entry.newest = Math.max(entry.newest, date);
          }

          if (result.total - lastReport >= 500) {
            lastReport = result.total;
            progress({ channel, kind: "scan", done: result.total, total: expected });
          }
          await maybeYield();
        }
        result.folders.push({ folder: info, total: count });
      }

      const domains = new Map();
      for (const sender of senders.values()) {
        const domain = sender.address.slice(sender.address.lastIndexOf("@") + 1);
        let entry = domains.get(domain);
        if (!entry) {
          entry = {
            domain,
            count: 0,
            unread: 0,
            senders: 0,
            oldest: sender.oldest,
            newest: sender.newest,
          };
          domains.set(domain, entry);
        }
        entry.count += sender.count;
        entry.unread += sender.unread;
        entry.senders++;
        entry.oldest = Math.min(entry.oldest, sender.oldest);
        entry.newest = Math.max(entry.newest, sender.newest);
      }

      const byCount = (a, b) => b.count - a.count;
      result.senders = [...senders.values()]
        .sort(byCount)
        .slice(0, top)
        .map(({ sample, ...sender }) => {
          let name = "";
          try {
            const parsed = MailServices.headerParser.parseDecodedHeader(sample.mime2DecodedAuthor);
            name = parsed[0]?.name ?? "";
          } catch (e) {
            // Keep the address only.
          }
          let known = false;
          try {
            known = !!MailServices.ab.cardForEmailAddress(sender.address);
          } catch (e) {
            // Address books may be unavailable.
          }
          return { ...sender, name, known };
        });
      result.senderCount = senders.size;
      result.domains = [...domains.values()].sort(byCount).slice(0, top);
      result.tags = [...tags.values()].sort(byCount).slice(0, top);
      progress({ channel, kind: "scan", done: result.total, total: result.total });
      return result;
    }

    function getCapabilities(accountId) {
      const server = getServer(accountId);
      const capabilities = {
        accountId,
        canHaveFilters: server.canHaveFilters,
        serverType: server.type,
        isNews: false,
        periodicMinutes: 10,
        incoming: {},
        manual: {},
        customHeaders: readCustomHeaders(),
        addressBooks: [],
        customTerms: [],
        customActions: [],
        templates: [],
      };
      if (!server.canHaveFilters) {
        return capabilities;
      }
      const serverScope = server.filterScope;
      capabilities.isNews = serverScope == Ci.nsMsgSearchScope.newsFilter;
      try {
        capabilities.periodicMinutes = server.getIntValue("periodicFilterRateMinutes");
      } catch (e) {
        // Keep the default.
      }
      // Same scope rules as Thunderbird's own filter editor.
      const manualScope =
        serverScope == Ci.nsMsgSearchScope.offlineMailFilter
          ? Ci.nsMsgSearchScope.offlineMail
          : Ci.nsMsgSearchScope.onlineManual;
      const validity = Cc["@mozilla.org/mail/search/validityManager;1"].getService(
        Ci.nsIMsgSearchValidityManager
      );
      const describe = scope => {
        const table = validity.getTable(scope);
        const available = new Set(table.getAvailableAttributes());
        const fields = {};
        const add = (field, attrib) => {
          if (!available.has(attrib)) {
            return;
          }
          const ops = table
            .getAvailableOperators(attrib)
            .map(op => NATIVE_TO_OP.get(op))
            .filter(Boolean);
          if (ops.length) {
            fields[field] = ops;
          }
        };
        for (const [field, attrib] of Object.entries(FIELD_TO_ATTRIB)) {
          add(field, attrib);
        }
        add("header", A.OtherHeader);
        return fields;
      };
      capabilities.incoming = describe(serverScope);
      capabilities.manual = describe(manualScope);
      for (const directory of MailServices.ab.directories) {
        capabilities.addressBooks.push({ uri: directory.URI, name: directory.dirName });
      }
      for (const term of MailServices.filters.getCustomTerms()) {
        capabilities.customTerms.push({ id: term.id, name: term.name });
      }
      capabilities.templates = listTemplates(server);
      for (const action of MailServices.filters.getCustomActions()) {
        capabilities.customActions.push({ id: action.id, name: action.name });
      }
      return capabilities;
    }

    /**
     * Unexpected errors would reach the extension as a bare "An unexpected
     * error occurred". Report what actually happened instead.
     */
    function guarded(api) {
      const wrapped = {};
      for (const [name, value] of Object.entries(api)) {
        if (typeof value != "function") {
          wrapped[name] = value;
          continue;
        }
        wrapped[name] = async (...args) => {
          try {
            return await value(...args);
          } catch (e) {
            if (e instanceof ExtensionError) {
              throw e;
            }
            console.error(`Thunderule: ${name} failed`, e);
            const where = e?.fileName
              ? ` (${String(e.fileName).replace(/^.*\//, "")}:${e.lineNumber})`
              : "";
            throw fail("INTERNAL", `${name}: ${e?.message ?? e}${where}`);
          }
        };
      }
      return wrapped;
    }

    return {
      thunderule: guarded({
        async getCapabilities(accountId) {
          return getCapabilities(accountId);
        },

        async listRules(accountId) {
          return listRules(accountId);
        },

        async saveRule(accountId, request) {
          const { target = null, rule, position = 0 } = request ?? {};
          if (!rule) {
            throw fail("NO_RULE");
          }
          return mutate(accountId, (list, server) => {
            const name = String(rule.name ?? "").trim();
            if (target) {
              const filter = locate(list, target);
              assertUniqueName(list, name, filter);
              writeRule(extension, filter, rule, server, { termSource: filter });
              return;
            }
            if (rule.lock) {
              throw fail("LOCKED");
            }
            assertUniqueName(list, name, null);
            const filter = list.createFilter(name);
            writeRule(extension, filter, rule, server);
            list.insertFilterAt(Math.min(Math.max(0, position), list.filterCount), filter);
          });
        },

        async deleteRules(accountId, targets) {
          return mutate(accountId, list => {
            const filters = targets.map(t => locate(list, t));
            for (const filter of filters) {
              list.removeFilter(filter);
            }
          });
        },

        async setRulesEnabled(accountId, targets, enabled) {
          return mutate(accountId, list => {
            const filters = targets.map(t => locate(list, t));
            for (const filter of filters) {
              filter.enabled = enabled;
            }
          });
        },

        async moveRule(accountId, target, toIndex) {
          return mutate(accountId, list => {
            const filter = locate(list, target);
            list.removeFilter(filter);
            list.insertFilterAt(Math.min(toIndex, list.filterCount), filter);
          });
        },

        preview,

        async cancelPreview(channel) {
          previews.get(channel)?.cancel();
        },

        runRules,
        undoMove,
        restoreMessages,

        async explainMessage(request) {
          return explainMessage(request);
        },

        scanFolders,

        async setLogging(accountId, enabled) {
          const { list } = getList(accountId);
          await backup(accountId, list);
          list.loggingEnabled = enabled;
          list.saveToDefaultFile();
          return { logging: list.loggingEnabled };
        },

        async readLog(accountId, options) {
          const { list } = getList(accountId);
          const result = { logging: list.loggingEnabled, entries: [] };
          try {
            list.flushLogIfNecessary();
          } catch (e) {
            // No open log stream.
          }
          let path;
          try {
            path = Services.io.newURI(list.logURL).QueryInterface(Ci.nsIFileURL).file.path;
          } catch (e) {
            return result;
          }
          if (!(await IOUtils.exists(path))) {
            return result;
          }
          const html = await IOUtils.readUTF8(path);
          result.entries = parseLog(extension, html, options ?? {});
          return result;
        },

        async clearLog(accountId) {
          const { list } = getList(accountId);
          list.clearLog();
        },

        async createBackup(accountId) {
          const { list } = getList(accountId);
          list.saveToDefaultFile();
          return { name: await backup(accountId, list, { force: true }) };
        },

        async listBackups(accountId) {
          getServer(accountId);
          const dir = backupDir(accountId);
          if (!(await IOUtils.exists(dir))) {
            return { directory: dir, backups: [] };
          }
          const backups = [];
          for (const path of await IOUtils.getChildren(dir)) {
            const name = PathUtils.filename(path);
            if (!/^msgFilterRules-.*\.dat$/.test(name)) {
              continue;
            }
            const info = await IOUtils.stat(path);
            backups.push({ name, size: info.size, created: info.lastModified });
          }
          backups.sort((a, b) => b.name.localeCompare(a.name));
          return { directory: dir, backups };
        },

        async restoreBackup(accountId, name) {
          if (!/^msgFilterRules-\w+\.dat$/.test(name)) {
            throw fail("INVALID_BACKUP");
          }
          const { server, list } = getList(accountId);
          const source = PathUtils.join(backupDir(accountId), name);
          if (!(await IOUtils.exists(source))) {
            throw fail("INVALID_BACKUP");
          }
          await backup(accountId, list, { force: true });
          const target = list.defaultFile.path;
          await IOUtils.copy(source, target);
          // Drop the cached list so Thunderbird parses the restored file.
          server.setFilterList(null);
          return listRules(accountId);
        },

        onProgress: new ExtensionCommon.EventManager({
          context,
          name: "thunderule.onProgress",
          register(fire) {
            progressListeners.add(fire);
            return () => progressListeners.delete(fire);
          },
        }).api(),
      }),
    };
  }
};
