# Embed Issues in another Worker

Run `bun run test:embedded` from the repository root. The command packs the
core and client workspaces, installs the tarballs in a temporary project,
type-checks that project and runs [the probe](probe.ts) in a local Worker
with a disposable D1 database. It requires no Cloudflare account. The
packages are development builds and have not been published.

[The host adapter](host.ts) is the part to copy. It translates the host's
verified sessions and grants into issue operations. The probe supplies
synthetic sessions to exercise the adapter and is only a test fixture.

## Use the engine

1. Give Issues a fresh D1 binding. Run `install(env.ISSUES)` from the host's
   migration path before handling issue requests. The standalone migration
   plan creates the issue tables, mutation receipts, a write guard table
   and a migration ledger. The standalone Worker also installs its shared
   tables and can adopt the original combined baseline. A conflicting table name requires a separate binding or a
   deliberate data migration.
2. Authenticate the caller in the host and call
   `issuesFor(env.ISSUES, verifiedSession)`. Use a stable person ID and a
   different credential ID for each independent session or agent grant.
   Labels are for display. Keep credentials and role assignments out of
   caller-provided data.
3. Call operations directly, for example
   `await work.claimIssue("WEB-1")`. A competing claim throws `LeaseHeld`
   with the holder ID, label, issue key and expiry. Resolve display names
   through the host's directory if desired.
4. Run `expireLeases()` from the host's schedule with a trusted system
   identity and the `teams.admin` grant. An optional `onWrite(team, version)`
   callback can wake live clients after a commit. Notifications are best
   effort. Clients can always pull from their last confirmed version.

The public engine lives at `@bolt-issues/core/issues`. Its required
`authorize(actor, permission)` callback checks grants on each call.
Permissions apply across the selected database. Use separate bindings for
independent tenants. The callback cannot filter individual teams within
a shared database. The host owns request validation and authentication.

## Retry an embedded command

Pass `{ mutationId }` as the second argument to `issues.forActor` for a
retryable action. Use a fresh ID per logical write and reuse it only when
retrying the same command with the same arguments. The host still verifies
the session and grants on every call. Receipts are scoped to the person,
credential and operation and expire after 24 hours.

## Use the cache alone

Import `createIssueCache` from `@bolt-issues/client/cache`. This entry
point has no Solid, browser storage or HTTP dependency. Adapt a source's
rows to `TeamPull` from `@bolt-issues/core/wire`, then call `cache.apply`
with each snapshot or delta in order. Persist the resulting changes and
`cache.confirmed` only. Draw rows from `cache.visible(id)`.

Call `cache.begin(id, fields)` to display an optimistic edit. Call the
returned handle's `confirm(version)` on success or `reject()` on refusal.
Continue pulling while edits are in flight. The cache keeps unrelated
fields current, retires an accepted edit once the confirmed version catches
up, and discards edits to deleted rows. The host handles transport,
reconnects and retries.
