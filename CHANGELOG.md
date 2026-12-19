# Changelog

All notable changes to Thunderule are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.1]

### Fixed

- The release package is now byte-identical no matter where it is built.
  Its files are stored uncompressed, because compressed bytes depended on the
  zlib build of the machine. The content is the same as in 0.1.0.

## [0.1.0]

First release.

### Added

- Rule list for Thunderbird's native message filters: every rule explained in
  one sentence, search, filters, bulk actions, reordering by drag and drop or
  keyboard, duplicate, copy to another account, run now.
- Rule editor with a live preview that runs the real Thunderbird search and
  says what it could not check.
- "From selection": tick messages, confirm what they have in common, save the
  rule or run it once. Also reachable from the message list's context menu.
- Cleanup assistant: senders, domains and subject tags that fill a folder,
  each sortable into a folder in one step, with undo.
- Alternatives: "(A and B) or (C and D)" as clickable blocks, stored as one
  ordinary filter per alternative and shown as a single rule.
- Starter templates, projects for grouping rules, and a folder picker that
  creates folders and nested subfolders.
- Temporary rules: run once without saving, or expire on a date.
- Protection list: senders no rule may sort away, stored as an ordinary
  filter at the top of the list.
- Log view based on Thunderbird's own filter log, with hit counts per rule
  and undo for manual runs (moves, read state, star, tags, priority).
- History of rule changes with before/after and revert.
- Export and import as readable JSON, automatic backups of the filter file
  before the first change of a session, restore from backup.
- German and English interface, light and dark colour scheme, styled after
  current macOS apps.
