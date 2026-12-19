/** English texts: the log view (manual runs and Thunderbird's filter log). */
import type { deLog } from './de.log';

export const enLog: Record<keyof typeof deLog, string> = {
  logTitle: 'Log',
  logSubtitle: 'What rules have done, and what you can take back.',
  logRefresh: 'Refresh',
  logNoAccounts: 'No account with rules',
  logNoAccountsBody: 'Once an account supports rules, its log appears here.',

  logSettingsHead: 'Logging',
  logKeep: 'Keep a log',
  logKeepNote:
    'Thunderbird writes this log itself, and only on this computer. Thunderule only reads it.',
  logOffNote:
    'The log is off. What rules do automatically on new messages is not recorded for this account.',
  logClear: 'Clear log',
  logClearAria: 'Clear the log of {account}',
  logClearTitle: 'Clear the log of {account}?',
  logClearBody:
    'All entries of this account are deleted from the Thunderbird log. This cannot be undone. Your rules stay unchanged.',
  logClearDone: 'Log of {account} cleared',
  logLoggingFailed: 'The log of {account} could not be switched on or off.',

  logRunsHead: 'Manual runs',
  logRunsEmpty: 'No runs yet',
  logRunsEmptyBody: 'When you apply rules with “Run now”, what they moved is listed here.',
  logRunsList: 'Manual runs',
  logRunOnce: 'One-time',
  logRunOnceTitle: 'This rule was not saved',
  logRunUndone: 'undone',
  logRunNoMoves: 'nothing moved',
  logRunNoRules: 'Rule without a name',
  logRunMatched_one: '{count} message',
  logRunMatched_other: '{count} messages',
  logRunUndoAria: 'Undo the run from {time}',

  logEntriesHead: 'What rules have done',
  logRange: 'Time range',
  logRange7: '7 days',
  logRange30: '30 days',
  logRangeAll: 'All',
  logRuleFilter: 'Rule',
  logRuleFilterAll: 'All rules',
  logSearch: 'Search sender or subject',
  logSearchPlaceholder: 'Sender or subject',
  logShownCount_one: '{count} entry',
  logShownCount_other: '{count} entries',
  logShownOf: '{shown} of {total} entries',
  logTruncated: 'Only the newest {count} entries are loaded.',

  logSummaryHead: 'Per rule in this range',
  logSummaryMails_one: '{count} message',
  logSummaryMails_other: '{count} messages',
  logSummaryLast: 'last {time}',
  logSummaryFilter: 'Show only entries of the rule “{rule}”',
  logSummaryNone: 'No matches in this range',
  logSummaryNoneHint: 'These rules did nothing in this range.',
  logSummaryAccount: 'Account {account}',

  logListLabel: 'Log entries',
  logColTime: 'Time',
  logColRule: 'Rule',
  logColAction: 'Action',
  logColSender: 'Sender',
  logColSubject: 'Subject',
  logNoSubject: '(no subject)',
  logUnknownTime: 'Time unknown',

  logLoading: 'Loading log …',
  logError: 'The log of {account} could not be read: {detail}',
  logRetry: 'Try again',
  logEmptyRange: 'No entries in this range',
  logEmptyRangeBody:
    'The log is on, but no rule did anything in this range. Choose a longer range.',
  logEmptyFilter: 'No matching entry',
  logEmptyFilterBody: 'No entry matches the rule and search.',
  logEmptyFilterReset: 'Reset filters',
  logAllOff: 'The log is switched off',
  logAllOffBody:
    'Without a log, what rules did automatically is missing. Switch it on above and Thunderbird records from the next message on.',
};
