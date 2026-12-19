/** English texts: settings and trust view (protected senders, transfer, backups, restrictions, permissions). */
import type { deSettings } from './de.settings';

export const enSettings: Record<keyof typeof deSettings, string> = {
  setTitle: 'Settings',
  setSubtitle: 'Protected senders, backups, export and what the add-on may do.',
  setNoAccounts: 'There is no account that supports rules.',

  // Protected senders
  setProtTitle: 'Protected senders',
  setProtIntro:
    'No rule runs for senders on this list. Technically it is an ordinary Thunderbird filter at the very top of the list: “If the sender is one of these entries, apply no further rules”.',
  setProtConsequence:
    'This applies to all rules below this list, including those that only set a tag. The list keeps working without Thunderule.',
  setProtEmpty:
    'Nobody is protected yet. Add a customer (anna@client.example), your bank (@mybank.example) or your tax adviser (@tax-miller.example), for example.',
  setProtLabel: 'Protect a sender or domain',
  setProtPlaceholder: 'anna@client.example or @client.example',
  setProtAdd: 'Add',
  setProtFormat: 'An address, or a domain with @ in front. Press Enter to add.',
  setProtErrEmpty: 'Enter an address or domain.',
  setProtErrDuplicate: '“{entry}” is already on the list.',
  setProtCount_one: '{count} entry',
  setProtCount_other: '{count} entries',
  setProtListLabel: 'Protected senders',
  setProtRemove: 'Remove {entry}',
  setProtRemoved: '“{entry}” removed from the protected senders.',
  setProtAdded: '“{entry}” protected.',
  setProtWarnDisabled: 'The protected senders list is switched off. Right now it protects nobody.',
  setProtWarnMoved:
    'The protected senders list is no longer at the very top. Rules above it can still match these senders.',
  setProtFix: 'Repair',
  setProtFixed: 'Protected senders list repaired and moved to the top.',

  // Export / import
  setTransTitle: 'Back up and transfer rules',
  setTransIntro:
    'Export the rules of an account as a readable file to keep them, or to move them to another account or computer. The file stays with you.',
  setExport: 'Export rules',
  setExportDone_one: '{count} rule exported.',
  setExportDone_other: '{count} rules exported.',
  setExportSkipped: 'Not exported because Thunderule cannot represent them completely: {names}',
  setExportEmpty: 'This account has no rules to export.',
  setImportLabel: 'Import rules (.json)',
  setImportHint: 'Imported rules go to the end of the list. Existing rules are never overwritten.',
  setImportReading: 'Reading file …',
  setImportErr_notJson: 'The file cannot be read. Choose a file that Thunderule exported.',
  setImportErr_wrongFormat: 'The file does not come from Thunderule or is damaged.',
  setImportErr_newerVersion:
    'The file was created with a newer version of Thunderule. Update the add-on and try again.',
  setImportErr_invalidRule: 'The file contains an invalid rule. Export it again from Thunderule.',
  setImportErr_noAccountMatch:
    'The file holds rules of several accounts, but none for this account. Import it into the account with the same name.',
  setExportAll: 'Export all accounts',
  setImportErr_other: 'The file could not be read: {detail}',
  setImportSummary_one: '{file}: {count} rule found. Nothing has been imported yet.',
  setImportSummary_other: '{file}: {count} rules found. Nothing has been imported yet.',
  setImportNone: '{file} contains no rules.',
  setImportRenamed: 'These names already exist. The rules are imported under a new name: {names}',
  setImportMissing:
    'These rules refer to folders that do not exist in this account. They are imported disabled: {names}',
  setImportConfirm_one: 'Import {count} rule',
  setImportConfirm_other: 'Import {count} rules',
  setImportDone: '{ok} imported, {failed} failed.',
  setImportFailedItem: '{name}: {reason}',
  setImportToast_one: '{count} rule imported.',
  setImportToast_other: '{count} rules imported.',

  // Backups
  setBackTitle: 'Backups',
  setBackIntro:
    'Thunderule copies Thunderbird’s rules file once after each Thunderbird start, before the first change, and keeps the newest 20 copies. Later changes in the same session are not in that copy: create a backup yourself before larger changes.',
  setBackFolder: 'Backup folder',
  setBackCreate: 'Back up now',
  setBackCreated: 'Backup created.',
  setBackNothing: 'There is no rules file yet that could be backed up.',
  setBackLoading: 'Loading backups …',
  setBackEmpty: 'No backups yet. They are created before the first change.',
  setBackLoadError: 'The backups could not be read: {detail}',
  setBackRetry: 'Reload',
  setBackListLabel: 'Existing backups',
  setBackRestore: 'Restore',
  setBackRestoreTitle: 'Restore the backup from {date}?',
  setBackRestoreBody:
    'All rules of the account “{account}” are replaced by the rules in this backup. The current state is backed up automatically first, so you can go back.',
  setBackRestored: 'Backup from {date} restored.',
  setBackSize: '{size}',

  // Restrictions
  setLockTitle: 'Restrictions',
  setLockIntro:
    'Restrictions keep dangerous actions from ending up in rules by accident. Existing rules stay unchanged.',
  setLockDelete: 'Lock the “Delete” action',
  setLockDeleteHint: 'No rule can newly get this action.',
  setLockForward: 'Lock the “Forward” action',
  setLockForwardHint: 'No rule can newly get this action.',
  setLockForced: 'Your organization has set this option.',
  setLockAdmin:
    'Administrators can enforce both locks through Thunderbird’s managed storage policy. The add-on is called thunderule@nurkert.github.io there, and the keys are lockDelete and lockForward.',

  // Permissions and trust
  setTrustTitle: 'Permissions and trust',
  setTrustIntro: 'What Thunderule may do, and what it needs that for.',
  setPermLabel: 'Permissions',
  setPerm_accountsRead: 'Read accounts and folders.',
  setPerm_accountsFolders: 'Create target folders when you ask for it.',
  setPerm_messagesRead:
    'Read messages (sender, subject, headers and body text) to show matches and shared traits.',
  setPerm_messagesTagsList: 'Read the list of your tags.',
  setPerm_storage: 'Store settings, expiry dates and manual runs on this computer.',
  setPerm_menus: 'Provide the entry in the right-click menu.',
  setPerm_alarms: 'Check whether temporary rules have expired.',
  setPerm_experiment: 'Experiment interface (see below).',
  setExpTitle: 'About the experiment interface',
  setExpBody:
    'Thunderbird has no official interface for rules. Thunderule therefore ships its own module with extended rights (src/experiment/api.js, one readable file). Such modules run with the same rights as Thunderbird itself: technically it could read all messages of all accounts, regardless of the permissions above. Thunderbird points this out at install time.',
  setExpUse:
    'The module reads and writes rules, computes previews, runs rules, reads Thunderbird’s log and creates backups. In the source code it is a single file (experiment/api.js).',
  setNetTitle: 'Network and data',
  setNetBody:
    'The add-on’s pages and background script cannot open connections; the content security policy forbids it. That restriction does not bind the module with extended rights: that it opens no connection can only be checked in the source (src/experiment/api.js contains no network call). There is no telemetry. Rules live in Thunderbird’s rules file, backups in the profile folder under thunderule-backups, and settings, expiry dates and the run history in the add-on’s local storage.',
  setVersion: 'Version {version}',
  setSource: 'Source code',
  setSourceText: 'github.com/nurkert/Thunderule',

  // Hints
  setHintsTitle: 'Hints',
  setHintsBody: 'Show the hints you dismissed and the welcome page again.',
  setHintsReset: 'Show hints again',
  setHintsDone: 'The hints will be shown again.',
};
