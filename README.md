<p align="center">
  <img src="docs/banner.svg" alt="Thunderule: Thunderbird filters, finally in control." width="100%">
</p>

# Thunderule

[![CI](https://github.com/nurkert/Thunderule/actions/workflows/ci.yml/badge.svg)](https://github.com/nurkert/Thunderule/actions/workflows/ci.yml)
[![License: MPL 2.0](https://img.shields.io/badge/license-MPL--2.0-informational)](LICENSE)

Thunderule is a Thunderbird add-on that manages Thunderbird's own message
filters in a fast, modern interface. It does not bring a second rule engine:
every rule you build is an ordinary Thunderbird filter, stored where
Thunderbird stores it, and it keeps working if you remove the add-on.

The interface is available in German and English and follows Thunderbird's
light or dark colour scheme.

![The rule list](docs/screenshots/rules.png)

## What it does

- **Rules.** Every filter of an account in the order it runs, each explained
  in one plain sentence. Search, filter chips (active, disabled, temporary,
  broken, never matched), bulk actions, reordering by drag and drop or
  `Alt`+`↑`/`↓`, duplicate, copy to another account, run now.
- **Editor with live preview.** While you edit, Thunderule runs the real
  Thunderbird search on the folder you pick and lists the messages the rule
  would match. When something cannot be checked (for example message bodies
  that are not available offline) it says so and reports "at least N"
  instead of a number it cannot vouch for.
- **From selection.** Tick a few messages, or select them in Thunderbird and
  choose _Create rule from selection…_ from the context menu. Thunderule
  shows what they have in common (same sender, same domain, same mailing
  list, a subject tag such as `[JIRA]`, a shared recipient, "I am only in
  CC") with the number of messages each proposal would match. You confirm the
  proposals one by one, pick an action and save, or run the rule once.
- **Clean up.** Scans a folder and ranks the senders, domains and subject
  tags that fill it. Open a group, check the newest messages, choose a folder
  and sort them, optionally keeping the rule for future mail. Each step can
  be undone.
- **Alternatives.** "(A and B) or (C and D), then …" is built by clicking
  blocks together, no syntax to learn. Thunderbird cannot express this in one
  filter (and evaluates mixed and/or chains inconsistently), so Thunderule
  stores one ordinary filter per alternative, named `Rule [1/2]`,
  `Rule [2/2]`, and shows them as a single rule again.
- **Templates and folders.** Starter rules for newsletters, invoices, parcel
  notifications, invitations, "only in CC" and more open as drafts in the
  editor. The folder picker creates folders on the spot, including nested
  ones: type `Customers/New/2026`.
- **Projects.** Give rules a project name, filter the list by project and
  switch a whole project off when it ends.
- **Temporary rules.** Run a rule once without saving it, or give it a last
  day. After that day Thunderule disables the rule (or deletes the rule, if
  you prefer). It never deletes mail when a rule expires.
- **Protected senders.** A list of addresses and domains that no rule may
  sort away. It is stored as an ordinary filter at the top of the list ("if
  the sender is one of these, stop applying further rules"), so it also
  works without the add-on.
- **Log and history.** Reads Thunderbird's own filter log: which rule did
  what to which message, hit counts per rule for the last 30 days, and rules
  that never matched. Manual runs can be undone from here: moved messages
  come back, and read state, star, tags and priority are reset. A history of
  the last 100 rule changes shows each rule before and after, with one-click
  revert.
- **Safety net.** A dry run with the exact number of affected messages
  before every manual run; a copy of the filter file before the first change
  of each session (the newest 20 are kept) with one-click restore; export
  and import as readable JSON; "delete" and "forward" can be locked, also by
  policy.

| Editor                                 | From selection                                    |
| -------------------------------------- | ------------------------------------------------- |
| ![Editor](docs/screenshots/editor.png) | ![From selection](docs/screenshots/selection.png) |

| Clean up                                        | Log                              |
| ----------------------------------------------- | -------------------------------- |
| ![Clean up](docs/screenshots/cleanup-group.png) | ![Log](docs/screenshots/log.png) |

## Install

Thunderule needs Thunderbird 140 or newer.

1. Download `thunderule-<version>.xpi` from the
   [latest release](https://github.com/nurkert/Thunderule/releases/latest).
2. In Thunderbird open _Add-ons and Themes_, click the gear icon and choose
   _Install Add-on From File…_.
3. Thunderbird tells you that the add-on has full access. That is expected
   and explained below. Open Thunderule from the toolbar button or with
   `Ctrl`+`Alt`+`R`.

Installs from a GitHub release update themselves: Thunderbird checks the
release page's `updates.json` on its normal add-on update schedule.

To verify a download, compare it with the `.sha256` file of the release, or
check the signed build provenance:

```sh
sha256sum --check thunderule-<version>.xpi.sha256
gh attestation verify thunderule-<version>.xpi --repo nurkert/Thunderule
```

Releases are reproducible: building the tagged source yields a byte-identical
`.xpi` (see [Development](#development)).

## What the add-on can do, and what it does not do

Thunderbird has no official extension interface for message filters. To read
and write them, Thunderule ships one small privileged module, a so-called
experiment API: [`src/experiment/api.js`](src/experiment/api.js). Add-ons
with such a module technically have full access to Thunderbird, which is why
Thunderbird shows a warning when you install it. The module is a single
readable file and is used for exactly this:

- reading and writing the filters of an account through Thunderbird's filter
  service,
- dry runs (searching folders with a rule's conditions),
- running filters on folders with Thunderbird's own filter runner,
- moving messages back when you undo a run,
- reading and clearing Thunderbird's filter log,
- copying the filter file into `thunderule-backups/` in your profile and
  restoring it from there.

What it does not do:

- **No network access.** The add-on's pages run under the content security
  policy `default-src 'none'`, which leaves no way to connect anywhere, and
  the code contains no request. There is no telemetry. The only network
  activity related to Thunderule is Thunderbird's own update check against
  GitHub, and only for installs from a GitHub release.
- **No hidden state in your mail.** Rules live in Thunderbird's
  `msgFilterRules.dat`. Thunderule additionally stores, in the add-on's
  local storage: its settings, the last day of temporary rules, the project
  of a rule, the last 100 rule changes, and the history of manual runs (rule
  names, folders and the Message-IDs needed to undo them).
- **No silent changes.** Rules whose conditions Thunderule cannot express
  (grouped conditions, mixed and/or, conditions from other add-ons) are
  shown read-only and written back untouched.

Other permissions: `accountsRead` and `accountsFolders` (list accounts and
folders, create a target folder), `messagesRead` (sender, subject and
headers for previews and commonalities), `messagesTagsList` (show tags),
`storage`, `menus` (the context menu entry) and `alarms` (check for expired
rules once an hour).

Please report security issues privately, see [SECURITY.md](SECURITY.md).

## Good to know

- **The protection list stops everything.** For protected senders no later
  rule runs, including rules that would only add a tag.
- **Temporary rules expire while Thunderbird runs.** Expiry is checked at
  startup and once an hour.
- **What undo cannot take back.** Undoing a manual run moves messages back
  and resets read state, star, tags and priority. Copies, forwards, replies
  and junk classifications stay, and deleted messages are in the account's
  trash, not restored by Thunderule. Automatic filtering of incoming mail is
  done by Thunderbird itself and has no undo.
- **Alternatives are several filters.** In Thunderbird's own filter dialog
  you see them as `Rule [1/2]`, `Rule [2/2]`. Rename or reorder them there
  and Thunderule shows them as separate rules again. A message that fits two
  alternatives is handled by both, unless the rule moves, deletes or stops.
- **Hit counts need the filter log.** Thunderbird only records what filters
  do while its filter log is switched on for the account. Thunderule offers
  the switch and shows a dash, not a zero, where the log is off.
- **Previews of body and custom-header conditions** are only complete for
  messages that are available offline. Thunderule says so when that applies.
- **Rules Thunderule does not edit.** Filters with grouped conditions, mixed
  and/or chains, or conditions and actions from other add-ons are shown and
  written back untouched; their conditions are read-only.

## Keyboard

| Where          | Keys                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everywhere     | `Alt`+`1`…`5` switch views, `n` new rule                                                                                                                      |
| Rule list      | `↑`/`↓` or `j`/`k` move, `Space` select, `Enter` edit, `t` toggle, `d` duplicate, `x` run now, `Alt`+`↑`/`↓` reorder, `Delete` delete (with undo), `/` search |
| Editor         | `Ctrl`+`Enter` save, `Ctrl`+`Shift`+`Enter` run, `Alt`+`↑`/`↓` reorder actions, `Esc` back                                                                    |
| From selection | `↑`/`↓` move, `Space` tick, `Shift`+`↑`/`↓` range, `1`…`9` confirm a proposal, `Ctrl`+`Enter` save                                                            |

## Development

```sh
npm ci
npm run build          # dist/
npm run package        # web-ext-artifacts/thunderule-<version>.xpi
npm run check          # types, lint, formatting, unit tests
npm run test:ui        # UI tests in headless Firefox against a mocked Thunderbird
npm run test:integration   # self-test inside a real, headless Thunderbird
npm run dev            # dist-dev/ui/index.html: the UI with a mocked Thunderbird, for a normal browser
```

How it fits together:

| Path                | What it is                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/experiment/`   | The privileged module: translates between Thunderbird's filters and the JSON rule model                                             |
| `src/shared/`       | Pure logic with unit tests: rule model, plain-language sentences, commonality analysis, validation, expiry, protection list, export |
| `src/ui/`           | The interface (Preact, signals, plain CSS)                                                                                          |
| `src/background/`   | Opens the tab, context menu, retires expired rules                                                                                  |
| `dev/mock.ts`       | A stand-in for Thunderbird with invented mail, used by `npm run dev` and the UI tests                                               |
| `test/integration/` | A self-test that runs inside Thunderbird against a throw-away profile                                                               |
| `scripts/`          | Build, reproducible zip writer, test runners                                                                                        |

The integration test starts the Thunderbird on your `PATH` (or
`THUNDERBIRD_BIN`) with a temporary profile; it never touches your own
profile. CI runs it against the oldest supported Thunderbird, the current
ESR and the current release.

To release, set the version in `package.json`, add a section to
`CHANGELOG.md` and push a tag `v<version>`. The release workflow runs all
tests, builds the `.xpi`, attests its provenance and publishes it together
with its checksum and the update manifest.

## License

[Mozilla Public License 2.0](LICENSE)
