# Security

Thunderule ships a privileged experiment API and writes to your Thunderbird
message filters, so security reports are taken seriously.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting instead:
_Security_ tab of this repository, then _Report a vulnerability_. Describe
what you found, how to reproduce it and which version is affected. You will
get an answer within a week.

## Scope

In scope: anything that lets mail content, rules or other data leave the
machine; anything that lets a message, a rule file or an imported export
make the add-on run code, change rules or move mail without the user asking
for it; flaws in the release and update process.

Supported: the latest release.

## Design notes for reviewers

- The privileged code is one file, `src/experiment/api.js`. Everything else
  runs as an ordinary extension page.
- Extension pages use the content security policy
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'`.
  There is no `connect-src`, so pages cannot open network connections.
- Message content is only ever rendered as text. Imports are validated field
  by field (`src/shared/transfer.ts`) before anything is written.
- Backups are addressed by file name only; names are checked against a fixed
  pattern before a restore.
- Release archives are built reproducibly and carry a build provenance
  attestation.
