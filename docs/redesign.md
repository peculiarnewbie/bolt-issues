# Independent developer tools for your Cloudflare account

**Proposed architecture · 12 December 2026**

Pick Issues, Git hosting, CI, or any combination. Tell your agent what to
connect. It uses `cf` to install the tools in your Cloudflare account, proves
they work with your existing systems, and leaves you with the configuration
to repeat the deployment. You own the code, data, access policies and bill.

> Deploy CI only. Keep our existing source host. Run the verify workflow on
> pushes to our release branches and send the result back to the commit.

That request is the design test. The team keeps its repository where it is,
chooses the integration and needs no account with the project maintainers.

> **This is the proposal the project was reorganised around, kept for its
> reasoning.** For what exists, read the [README](../README.md) and
> [architecture](architecture.md). Choosing tools, installing with an agent,
> embedding Issues, Git hosting and media are built. CI, outbound webhooks,
> `/api/v1/capabilities` and the connectors aren't.

**Read by goal**

- **Install** — [Operator experience](#2-the-installation-experience),
  [resources](#3-what-each-installation-contains) and
  [identity](#4-identity-without-running-an-account-service).
- **Connect** — [Integration options](#6-three-ways-to-integrate) and
  [agent discovery](#7-discovery-for-agents).
- **Build** — [Package boundaries](#5-boundaries-in-the-repository),
  [writes and events](#8-correctness-belongs-to-the-tool-that-owns-the-data),
  [client sync](#9-browser-and-synchronization) and
  [embedding](#10-reuse-in-another-application).
- **Migrate** — [Upgrades and recovery](#11-upgrades-disablement-and-recovery)
  and [delivery order](#12-delivery-order-and-proof).

## 1. What we ship

| Deliverable                     | What the person installing it gets                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| One application                 | A Worker with a static web app and the selected tools. One D1 database by default.                                                    |
| One deployment guide for agents | A versioned `SKILL.md`, the same steps in plain documentation, tested configurations and verification commands.                       |
| Independent tools               | Each owns its operations, data, permissions, jobs and optional UI. A host application can consume one without adopting the whole app. |
| Integration contracts           | Typed commands, event schemas, scoped HTTP access, signed outbound webhooks and small, replaceable examples.                          |

The project operates no central service. We do not register installations,
hold Cloudflare credentials, manage tenants, broker logins or run a separate
deployment service. No project-specific installer, plugin marketplace or
workflow language is required. The native Cloudflare configuration stays
readable and editable.

**Two kinds of agent have different authority.** An installation agent uses
the owner's authorized Cloudflare CLI session to deploy. A day-to-day agent
uses a scoped application identity to claim work, open a change or start a
run. Application agents never need the deployment credential.

## 2. The installation experience

### One source of configuration

Keep [the Worker's Cloudflare configuration](../apps/worker/cloudflare.config.ts)
as the deployment entry point. It imports one small, data-only selection
owned by the installing team. Commit that selection in the team's deployment
checkout. Keep credentials in Cloudflare secrets or the operator's credential
store. This example shows a proposed build input for CI alone.

```ts
export default {
	name: "acme-builds",
	hostname: "builds.example.com",
	tools: ["ci"],
	integrations: [],
} as const;
```

This selection would enable CI's source upload and run API. An existing
system could call it directly. An optional source adapter could
later replace the upload. Choosing more tools never turns on automation
between them without a corresponding integration.

Selection controls which code and binding declarations enter the build.
At runtime a compiled module is on when all its required bindings exist.
Use a module-specific binding to distinguish each tool, even when tools
share D1. Avoid a second set of runtime feature flags. The install check
reports a requested tool that is missing a binding as an incomplete install.

### The agent's procedure

1. **Inspect.** Read the deployment guide at the chosen release. Discover
   the intended account, existing Worker, resource names, hostname, Access
   application and deployment revision. Reuse a configured CLI profile.
   If login is needed the owner completes `cf auth login` locally.
2. **Plan.** Translate the request into the smallest selection. Show the
   account, additions, resources to reuse, access changes and services
   that may incur charges. Check account entitlements and permissions.
   A missing prerequisite should name the service and the available fix.
   Do not silently enable unrelated tools or switch accounts.
3. **Configure.** Preserve existing database, namespace and bucket identities.
   Set up or reuse the hostname's Access policy, application audience and
   explicit administrative grant. Use separate, limited credentials for
   automation. Keep secret values out of prompts, files in version control,
   logs and the completion report.
4. **Build and check.** Resolve the selection, regenerate the derived config,
   run contract and migration checks, build the web assets, then bundle
   Elysia ahead of time and run the Worker deployment dry run. Inspect the
   resulting bindings. A dry run establishes buildability. Account access
   and real resource availability need their own checks.
5. **Deploy.** Use the repo's Worker deployment script, which invokes
   `cf deploy`. Allow [supported resources to be provisioned by
   cf](https://developers.cloudflare.com/cf/projects/). For a resource or
   policy that needs explicit setup, inspect and reconcile it with `cf`
   first. Record the resulting identifiers and deployed version. If setup
   is interrupted, the next attempt resumes from the resources it finds.
6. **Verify.** Check that anonymous access is denied, the intended identities
   work, the discovery documents match the selection, and a real operation
   succeeds for each selected tool. Exercise the requested integration with
   a test event and verify the result at its destination.
7. **Hand back.** Report the URL, active tools, connected systems, release,
   test results and any remaining owner action. Leave the non-secret
   configuration, previous version and upgrade instructions with the owner.

The guide should use the existing project commands where possible. These
are the current local checks from the repository root after installation.

```sh
bun check
bun test
bun scripts/migrations.ts --check
bun scripts/cloudflare-config.ts --check
bun run --cwd apps/web build
bun run --cwd apps/worker deploy:dry-run
```

Use `bun run cf:config` after a deliberate configuration change. The release
guide must build fresh assets before `bun run --cwd apps/worker deploy`.
The Worker script compiles the server and consumes the web build. Running
a bare `cf deploy` in an unbuilt checkout can miss those steps.

## 3. What each installation contains

| Selection   | Resources in addition to the shared Worker, assets and D1                     | First useful verification                                                                                      |
| ----------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| None        | None                                                                          | Authorized discovery works. Home offers setup guidance. No issue tables, team request, sockets or module jobs. |
| Issues      | Team sync Durable Object and lease expiry schedule                            | Create an issue, claim it and see an edit in another tab.                                                      |
| Git         | Artifacts namespace, merge Workflow and Git operations Container              | Create a repository, push a proposed change, review and merge it without CI.                                   |
| CI          | Run Workflow, execution Container and R2 storage for inputs, outputs and logs | Submit an immutable source archive and run a test without any repository integration.                          |
| Attachments | R2 object storage                                                             | Upload and retrieve an authorized file independently of an issue.                                              |

Provision each shared resource once. The scheduler runs only when a job or
delivery consumer needs it. A combined installation is the union of its
tools' resources plus explicitly selected connectors. Git's merge machinery
belongs to Git. A CI installation can run without Artifacts. Attachments
do not require Issues, and CI stores its own logs independently.

Check the [container build prerequisites](https://developers.cloudflare.com/containers/get-started/)
only for profiles with containers. A local image build normally needs a
running Docker engine. The Issues-only path should never require it.

### One deployable application

```text
Browser / agent / connected system
                 |
     Hostname protected by Access
                 |
       +---------+----------+
       |                    |
  Static web assets    Worker HTTP + WebSocket handlers
                            |
                     Identity and permissions
                            |
              +-------------+-------------+
              |             |             |
            Issues         Git            CI       ... selected tools
              |             |             |
              +---- owned D1 tables ------+
                            |
                   committed event log
                            |
              optional consumers and deliveries
```

A direct command goes to the tool that owns the change. Events announce
committed facts. Each integration decides what to do with them. The shared
Worker has no rule saying a merge should close an issue or a push should
start a build.

## 4. Identity without running an account service

> **Changed 22 December 2026.** The built-in sign-in is now the default.
> Access and a host application's accounts are alternatives behind one
> adapter ([Sign-in](sign-in.md)). Access stops Git clients and webhooks at
> the edge and suits a single owner better than a team. The rest of this
> section applies to installations that choose it.

Use [Cloudflare Access on the application hostname](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
by default. It requires Zero Trust setup and the appropriate permissions.
A protected `workers.dev` hostname can serve a trial. Prefer a custom hostname
for production. Disable or separately protect alternate routes and previews.
Do not publish a working administrative endpoint while protection is missing.

Two constraints matter for this particular app. Worker-level Access currently
rejects WebSocket upgrades. Use a hostname-based Access application and test
the actual upgrade. Workers with Static Assets also cannot rely on
`ctx.access` reaching application code. For protected requests, including
socket upgrades, [validate the Access assertion](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
against the expected issuer, audience, signing keys and validity times.
Reject missing or invalid assertions. Keep same-origin checks for browser
writes and socket upgrades.

| Caller                        | Identity and authority                                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Person                        | Access handles sign-in through the team's identity provider. Map the verified issuer and subject to a stable local ID.                                                                                                                                 |
| Agent or external system      | Give each independent caller a [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) and a Service Auth policy. Map the verified service identity to explicit application permissions. |
| Scheduled task or integration | Give it a named internal identity with only the operations and resources it needs. Record the triggering event and initiating actor separately.                                                                                                        |
| Embedded installation         | The host supplies a trusted identity adapter and permission policy. It can keep its existing sign-in and transport.                                                                                                                                    |

A service token identifies a machine. Its [application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
can have an empty `sub`. Use the verified service identifier, such as
`common_name`, and an issuer namespace. Record a human sponsor only when an
authorized mapping establishes one. Never infer delegation from an email
header, user-supplied label or account name. Two agents sharing a credential
cannot be distinguished reliably. Give them separate credentials.

Keep a small local record for attribution, assignment and display names.
Permissions come from a deployment-owned mapping of trusted identities or
groups to grants, narrowed by the tool's resource checks. Unmapped services
get no grants. A first visit grants no administrative authority. Leases bind
to a stable credential identity across assertion refreshes. Git records who
could push a revision and prevents those credentials from approving it.

For existing installations keep the current sign-in implementation as a
compatibility adapter. Preserve existing IDs, roles, history and API operations.
Provide an explicit, verified mapping before switching identity providers.
Prove administrator access and rollback before retiring old login paths.
Keep localhost development sign-in local. Defer new password, OAuth server,
device-flow and account-management work until a concrete client requires it.

## 5. Boundaries in the repository

Keep Bun workspaces, plain TypeScript, Elysia 2 with TypeBox, Drizzle on D1,
Solid and the existing ahead-of-time build. Use ordinary functions and
explicit imports. The following layout is a target for ownership. Create
a new package when it has a real caller.

```text
apps/
  worker/         cf configuration, typed route composition, runtime exports
  web/            static shell, navigation and lazy page registration
packages/
  core/           public ports, event envelope, identity and migration types
  api/            op(), permission checks, problem details and OpenAPI
  auth/           Access adapter and existing sign-in compatibility adapter
  client/         sync reconciliation, HTTP transport, storage, Solid adapter
modules/
  issues/         issue engine, workflow, leases, issue sync and schema
  git/            repositories, reviews, merges and schema
  ci/             inputs, workflows, runs, logs and schema
  attachments/    media validation, storage and retrieval
integrations/     optional adapters and event handlers, one policy per folder
examples/         minimal installs, external caller and embedding tests
skills/
  deploy/         installation and upgrade instructions for agents
```

### Imports and ownership

- Expose `@bolt-issues/core/ports` as a narrow public entry point. It contains
  the contracts shared across modules. Give framework-free wire data and test
  helpers separate entry points. Keep existing public import paths available
  during migration.
- Within the workspace a module imports only core ports. It owns its own
  tables, migrations, domain operations, declarations and optional page
  components. A module cannot import a peer, the Worker, the API package or
  another tool's tables. Apply this to relative paths and type-only imports.
- The Worker composes HTTP adapters. A route adapter imports its module's
  public entry point and the API helpers, translates TypeBox inputs into a
  command and returns a declared result. The web app binds components to
  router paths and shared presentation code. Keep both adapters outside
  the restricted module directory.
- Integrations receive explicit operations through ports. They do not write
  another tool's tables. A module gets its own configured bindings and the
  capabilities it requested. The shared Worker is a trust boundary. Code
  compiled into it must be trusted even if its TypeScript interface is narrow.
- Keep product-owned event schemas, issue types and lease policy with their
  module. The shared event log stores an envelope and a versioned payload.
  Add no product-specific fields to the shared identity or request context.
- Start with the event log, migration runner and adapters in existing packages.
  Split them out only when independent consumption warrants the overhead.

### One registration, two phases

A module declares its name, required bindings, permission definitions, owned
migrations, provided capabilities, events and scheduled handlers. The app
pairs that declaration with concrete adapters once. An integration declares
its required capability versions, event subscriptions and grants.

**At build time**, resolve selected entries into explicit imports for the
Worker configuration, typed Elysia plugin chain, web routes and named
Cloudflare exports. Keep the inferred `App` type for Eden. Avoid erasing
route types in a loop over `AnyElysia`. Check duplicate operation IDs,
routes, permissions, binding names and consumer names. Reject missing or
ambiguous providers with a suggested correction. Do not guess which
repository host a user meant.

The Bun compiler imports [app.ts](../apps/worker/src/app.ts). That import
graph must be safe without Cloudflare bindings or runtime `cloudflare:*`
imports. Keep Durable Object, Workflow and Container exports in the Worker
entry. No runtime route compilation or remote plugin loading.

**At startup**, resolve the compiled declarations against actual bindings.
Use one resulting set for migrations, route guards, permissions, WebSocket
upgrades, scheduled work, event handlers, discovery and navigation. Handlers
resolve `services()` at request time. Identity stays request-scoped.
An off module answers 404, contributes no grants or jobs and disappears from
the deployed spec. Loss of a connector leaves independent tools available.
Expose the missing requirement to the operator without exposing secret values.

## 6. Three ways to integrate

| Need                                      | Interface                                                 | Product redeploy?                      |
| ----------------------------------------- | --------------------------------------------------------- | -------------------------------------- |
| Call a tool from an existing system       | Authenticated HTTP operations, typed client if desired    | No                                     |
| React to a tool from an existing system   | Authorized event subscription and signed outbound webhook | No, once delivery support is installed |
| Add a provider, custom UI or local policy | Reviewed TypeScript adapter in the deployment checkout    | Yes                                    |

Use a **command** to request a change, a **capability** to obtain an operation
from a provider and an **event** to describe a fact that already happened.
A deployment can use one of these interfaces without adopting all three.

Split [the current combined code-host port](../packages/core/src/ports.ts)
by what callers need. Reading an immutable revision, describing links,
publishing a check and suggesting a branch name are independent operations.
A CI run only needs its input and a permitted workflow. A connector can
supply input without receiving permission to push code or manage issues.

### Worked example — an external host and CI only

1. The agent selects CI, configures a trusted `verify` workflow and grants
   a connector permission to supply inputs and start runs for one project.
2. An existing job or a small adapter on the user's Cloudflare account
   handles the source host's push notification. It verifies its origin,
   checks the release branch policy and resolves the immutable revision.
   A provider that cannot send Access credentials can use this adapter as
   its dedicated, signature-verified ingress. Keep the product API private.
3. The connector uploads the exact source snapshot and receives an immutable
   input ID and digest. A configured source reader can instead resolve a
   named repository and revision. Store credentials in the adapter.
4. The connector calls the proposed `startRun` operation. It reuses the same
   immutable input and mutation ID on redelivery. The server returns the
   original run ID on retry. Authentication headers are omitted below.

```http
POST /api/v1/ci/runs
Content-Type: application/json
Mutation-Id: release-push-284-verify

{
  "project": "web",
  "workflow": "verify",
  "source": { "kind": "upload", "inputId": "input_7" },
  "correlationId": "release-push-284"
}
```

5. CI checks that the caller may use that input and workflow together,
   records the run and schedules execution. The caller can inspect status
   and per-step log excerpts through HTTP. CI emits a versioned completion
   event with the run ID, outcome, digest and correlation ID.
6. The connector maps the correlation ID back to the exact source revision
   and reports the result through the host's API. If reporting fails,
   retry the delivery without starting a new build. Deliberate reruns
   receive new attempt IDs.

Here is the proposed event that makes the round trip possible. A subscriber
can correlate it without knowing the source host or having access to the
uploaded files. The example digest is illustrative.

```json
{
	"source": "acme-builds/ci",
	"id": "event_18",
	"kind": "ci.run.completed",
	"schemaVersion": 1,
	"subject": "ci:run_18",
	"at": "2026-12-12T10:01:00Z",
	"correlationId": "release-push-284",
	"payload": {
		"runId": "run_18",
		"attempt": 1,
		"outcome": "passed",
		"digest": "sha256:67ce153ab51a8c008bb6e2a96e8600daf5d4a0037bec7320315f82e7cc35ca7d"
	}
}
```

This same CI installation can accept a manually submitted archive. No
provider-specific branch, pull request, checkout URL or file convention is
mandatory. Uploaded code is untrusted. Validate archive paths and size,
use an isolated execution environment with bounded resources and time,
and keep deployment credentials and privileged workflows away from it.
Use a trusted workflow definition independent of the revision being tested.

### Other recipes people can choose

| Input               | Optional policy                                          | Command                  |
| ------------------- | -------------------------------------------------------- | ------------------------ |
| Pull request opened | Parse issue keys and distinguish fixes from mentions     | Link matching issues     |
| Change merged       | Move forward only when the last fixing change has landed | Update issue state       |
| Failed run          | Group by project and failure signature                   | Open or update one issue |
| Issue claimed       | Apply the team's naming rule                             | Suggest a branch         |

Publish these as small examples with fixtures. Teams can change the rules
without forking the engines. Installing Git alongside Issues has no implicit
permission to move work. A check can come from any CI system.

## 7. Discovery for agents

An agent should be able to answer four questions using the live installation.

| Question                    | Contract                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| What is installed?          | `GET /api/v1/meta` with active names, versions and discovery links. Preserve existing fields.                                              |
| Who am I and what may I do? | `GET /api/v1/me` with verified actor, credential kind and effective permissions.                                                           |
| What can I call?            | `GET /openapi.json` for the enabled operations, schemas, permission requirements and agent annotations.                                    |
| What can I connect?         | Proposed `GET /api/v1/capabilities` for versioned capabilities, provider IDs, accepted inputs, emitted event schemas and example payloads. |

Publish the event and operation descriptions from the same declarations
used by the build and validators. Keep deployment-only requirements in the
local module manifest. Discovery must never reveal secrets or grant access.
Enforce authorization again on every call, including direct commands from
an integration. Hide sensitive discovery details from unprivileged callers.

Keep existing `/api/v1` paths and stable operation IDs. An enabled module
keeps its earlier contracts. Use `op()` on every API operation, strict
TypeBox input and response schemas, unique field names across path, query
and body, GET for reads and explicit verbs for writes. Preserve `x-agent`
and `x-permission`. Keep destructive operations distinguishable and hidden
operations out of agent tool lists. Return actionable problem details.
A null result always has a named field.

Extend [the contract test](../apps/worker/test/contract.test.ts) to check
the served spec for each selection, including declared success responses,
auth schemes, operation IDs, event examples and disabled features. An
external agent should need only the URL, its authorized credentials and
these contracts. A particular gateway, SDK, CLI or MCP server is optional.

## 8. Correctness belongs to the tool that owns the data

### Commands and retries

An HTTP handler, an agent and a local integration should all invoke the same
authorized command. Identity, time and storage are explicit inputs. Each tool
owns the rules for a successful change. Keep one small implementation of
receipt storage and event insertion that tools can include in their batches.

All current v1 writes accept `Mutation-Id`. A receipt is scoped to the
verified person, credential, operation and ID. Bind it to a fingerprint of the normalized request including
the target resource. A matching retry returns the original status, result
identifiers and version. Reusing the key for different input returns a 409
with corrective instructions. Authorize the caller before serving a replay.
Keep ordinary receipts for a documented retry window, initially 24 hours.
Use durable, distinct business keys for automation that may retry later.

Commit the receipt, domain changes, audit entry and any emitted events in
the [same D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/).
Generate IDs before the batch or select the newly allocated values inside it.
A competing receipt insert must roll back the losing batch. Recover by
reading the committed result. Never persist reusable secrets in receipts.
Long jobs return a durable run ID. An idempotent dispatcher starts a Workflow
after commit, with scheduled recovery for a missed start.

### Issues

Evolve [teamBatch](../packages/core/src/sync.ts) into an Issues-only commit
function. An operation like claiming work decides whether the state may
change. The commit function ensures that every affected reader can observe
the result.

- Claim, renewal, release and expiry check ownership and expiry at write
  time. Make the condition guard the entire change, including state updates,
  history and stamps. A lost race or failed batch leaves no partial lease.
- Distinguish directly edited issues from rows whose displayed data changed.
  Renew leases only for direct edits by the holding credential. Creating,
  moving, completing or deleting a child updates the relevant parent counts.
- Group affected IDs by the team that owns them. Bump and stamp each team
  with its own version in the same batch. Record a tombstone for deletion.
  Notify each affected team only after commit. A cross-team parent must never
  receive the child's team version.
- Keep the credential-bound claim, next, criteria, comment, link and release
  operations. Preserve existing lease duration and attribution. Move the
  policy for interpreting external development activity into an optional
  integration. Plain issue links continue to work with every provider off.
- Respect the D1 bound-parameter budget on bulk inserts as well as reads.
  Chunk ID lists at 50. Calculate insert sizes from parameters per row.

### Git, CI and attachments

Git owns repository permissions, pull requests, head-specific reviews,
protected branches and merge decisions. Use [repo-scoped Artifacts
credentials](https://developers.cloudflare.com/artifacts/guides/authentication/)
for reads. Mediate proposed writes through a constrained path so ordinary
contributors cannot update protected refs directly. Recheck the reviewed
head and base before committing a merge. Required checks are explicit
repository policy. A missing required check blocks the merge with a reason.

CI owns immutable inputs, workflow versions, attempts, cancellation, resource
limits and log retention. Save the source digest and workflow version with
each attempt. Give agents status, bounded step logs and failure excerpts.
Report a run's result independently of any provider's delivery status.

Attachments own their objects, content validation, limits, authorization and
retention. Return an opaque file reference. An integration can render it in an
issue or a review. Deleting an issue cannot silently delete shared objects.

### Event delivery

Use the existing D1 event log. Keep issue timelines as user-facing history.
Do not require event replay to rebuild normal application state.

- A fact carries a source instance, source event ID, kind, schema version,
  subject, occurrence time, correlation ID and validated payload. Use a
  source-scoped unique key. Two installations can both send event `42`.
  Preserve existing event kinds through adapters during migration.
- Initialize a new consumer's cursor at the log tail **before** accepting
  work for that registration. Existing cursors resume from their last
  committed position. Make historical replay an explicit operator action.
- Dispatch after commit in `waitUntil` and retry on a schedule. Give each
  consumer a stable ID, ordered progress and independent failure handling.
  Use conditional claims to coordinate concurrent drains. Delivery is at
  least once. Deduplicate side effects by consumer and source event identity.
- After failure, record the error and retry time, back off and expose lag.
  A failing subscriber cannot stall another or fail the original command.
  Retain unprocessed events and make a stalled cursor visible. Bound causal
  chains so two integrations cannot continually trigger each other.
- Outbound subscriptions require an authorized destination and event scope.
  Sign the timestamp, delivery ID and exact body. Verify the signature and
  freshness at the receiver, reject repeat effects and support key rotation.
  Restrict destinations to approved HTTPS endpoints and block redirects to
  unapproved destinations. Exclude secrets and private fields outside scope.

## 9. Browser and synchronization

The web app boots with the active tools and caller permissions. Preserve
the existing metadata and caller endpoints and cache their results. Render
the selected tool directly if there is only one. With multiple tools show
links to their own home pages. With none, show installation guidance.
A CI-only home must never request teams or open an issue socket.

Keep file-based routing, router links, virtual lists, small route configuration
and lazy page code. Share filtering, sorting and editing commands across issue
views. Load detail, comments and history independently of the cached row.
A direct link to a closed issue can load its detail even when it is absent
from the open list.

### Separate confirmed state from what the user sees

| Responsibility  | What it owns                                                        |
| --------------- | ------------------------------------------------------------------- |
| Source          | Pull, subscribe, reconnect and translate the transport protocol     |
| Confirmed cache | Server rows, tombstones, metadata and the cursor persisted together |
| Pending changes | Ordered field patches, mutation IDs and acknowledgements            |
| Solid adapter   | Derived visible rows and minimal field-level updates                |

Always apply incoming server rows to confirmed state, including rows being
edited. Reapply only the still-pending fields for display. Persist confirmed
data only. Retire a patch once the response and confirmed version agree,
regardless of which came first. On refusal remove just that patch. A timeout
with an unknown outcome can retry with the same mutation ID. Reconcile
deletions explicitly, without resurrecting a deleted row.

**Example.** Jane changes a title while someone else raises priority. A delta
arrives before her request returns. The new priority appears immediately.
The pending title remains visible. If her edit fails, the latest confirmed
title returns and the new priority stays.

Keep per-person, per-deployment caches, clear or isolate them on identity
change, and validate cache format versions. Keep the first paint local,
open live sync in parallel and catch up on reconnect and visibility.
Never wait on a source host to draw lists. Cache linked status separately
and give it a refresh path even when no issue version changes.

Preserve the [existing performance budgets](architecture.md#11-speed-budgets).
Measure cold start, reload, in-app navigation, optimistic edits, live updates
and initial JavaScript for each selection. Change transports behind the
source interface. Generalize for a second tool only after using it there.

## 10. Reuse in another application

Make the standalone app the first consumer of the same interfaces offered
to other applications. An existing host should be able to adopt one part
at a time while keeping its own shell, identity, RPC clients and release
process.

1. **Client first.** Adapt the host's snapshot and delta responses to the
   confirmed-cache contract. Keep host-specific identity, link, claim and
   status fields in its adapter. Adapt the live connection independently.
2. **Independent logic next.** Extract pure rules such as view filtering,
   progress calculation and CI log slicing when they have two consumers.
   No Worker startup, router or database import should occur on import.
3. **Whole tools when useful.** Embed the same command handlers with the
   host's identity adapter, per-tool storage and event publisher. Let the
   host own migration execution. Never automatically apply the standalone
   migration ledger to an unrelated application's tables.

### Working prototype

The [embedded example](../examples/embedded-issues/README.md) runs from
packed libraries outside the workspace with `bun run test:embedded`.
The Worker routes and a second host now use `@bolt-issues/core/issues`.
The second host supplies sessions, permissions and its own D1 binding.
It can omit the account directory, shared event log, HTTP framework and
live notifications. The engine currently checks database-wide permissions.
It has no team-level isolation.

The headless `@bolt-issues/client/cache` entry point and the Solid app use
the same confirmed rows and pending edits. The isolated test exercises a
claim race, a denied release, a concurrent update, a rollback and a release
in a local Worker. It leaves transport and persistence to the host.

The existing Worker retains its original migration ledger. A fresh embedded
host uses the plan in `@bolt-issues/core/issues/d1` for Issues and receipts.
Tests compare the resulting issue tables and indexes across both histories.
Neither path migrates a pre-existing foreign schema.

## 11. Upgrades, disablement and recovery

**An upgrade changes code while preserving the owner's selection and data.**
Keep local integrations outside upstream-owned implementation files. Review
the release diff, migration plan, newly required bindings and permissions.
Build from the lockfile, run the dry run, deploy and repeat the original
smoke tests. A second identical run should leave resource identities intact.

### Moving existing databases safely

The [original core migration](../packages/core/src/migrations.generated.ts)
creates the users, event and issue tables together. Moving files cannot
separate their migration history. Use two tested starting points.

- **Fresh D1.** Generate separate baseline migrations for shared data and
  each tool with Drizzle. Apply only the selected migrations. A fresh
  CI-only database contains no issue tables, local login tables or leases.
- **Existing D1.** Keep historical migration IDs and SQL immutable. Detect
  the known ledger, verify the expected table and index shapes, then record
  the equivalent new baseline entries transactionally without recreating
  tables. Preserve identities, links, leases, team versions and event cursors.
  Stop on unfamiliar or partial schemas and explain the mismatch. Apply
  subsequent additive changes through the normal generated migrations.

Compute one ordered migration list before calling the existing per-database
migration runner. Ensure initial registration and migrations finish before
requests or jobs use those tables. Prefer additive schema changes compatible
with the previous Worker. Back up before irreversible changes. Rolling back
a Worker version does not reverse database writes.

### Turning tools off

First stop new jobs and deliveries, then finish or explicitly cancel work
already accepted. Report affected integrations and required checks. Remove
the tool from selection and redeploy. Preserve its resource identities, data,
migration ledger and cursor history. Disable unused credentials. Re-enabling
must reconnect to the same data. Explain the backlog and allow an explicit
resume or reset before restarting side effects. Destruction is a separate,
explicit operation. A configuration change must never delete stored data.

Operators need a small diagnostics view or command output showing the release,
active tools, missing bindings, schema revision, consumer lag, failed jobs
and delivery retries. Keep it inside the deployment and restrict it to
authorized operators. Correlate a command, event, run and delivery by ID.

## 12. Delivery order and proof

| Phase                          | Work                                                                                                                                               | Exit condition                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Establish a safe baseline   | Fix the clock-dependent lease test, atomic claims, parent invalidation, mutation receipts, optimistic reconciliation and missing response schemas. | Failure injection leaves no partial claim. A duplicate create returns the same issue. Concurrent edits converge. Existing operation IDs remain stable. |
| 2. Make Issues optional        | Separate shared and issue migrations, introduce the typed registration path, move issue-specific operations and UI behind it.                      | An empty install and an Issues-only install both build. A populated database upgrades without losing data.                                             |
| 3. Prove agent installation    | Add the deployment skill, Access adapter, owner configuration, upgrade instructions and real-account smoke tests.                                  | An agent deploys Issues from a clean checkout, verifies access and live updates, reruns setup and upgrades without creating a second database.         |
| 4. Prove independence with CI  | Accept immutable uploads, run a trusted workflow, expose results, signed delivery and discovery.                                                   | An agent connects an external system to CI without enabling Git or Issues. Duplicate delivery starts one intended run.                                 |
| 5. Add independent Git hosting | Ship repositories, proposed changes, reviews and merges. Provide opt-in connectors for checks and issue automation.                                | Git works alone. An external check and the bundled CI can satisfy the same policy.                                                                     |
| 6. Prove reuse and extend      | Run the external-consumer fixture, add the first independently consumed release and optional attachments.                                          | A second application uses the client or a tool without importing the standalone Worker or replacing its authentication.                                |

Run the build, import-boundary checks, served OpenAPI checks, migrations and
route tests for all eight subsets of Issues, Git and CI, including none.
Add cases for partial bindings, unavailable providers, omitted permissions,
duplicate events, concurrent drains, browser reconnects and disable/re-enable.
Test optional adapters separately. Run a real deployment rehearsal for each
new Cloudflare resource type before claiming it works in a fresh account.

The first release milestone is narrow. An owner gives an agent the repository
and a Cloudflare account. The agent installs Issues, verifies a real change,
and can repeat or upgrade the deployment safely. The next milestone is CI
alone with someone else's source host. Those two installations establish
both halves of the promise.
