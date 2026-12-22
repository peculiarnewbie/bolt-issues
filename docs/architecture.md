# Architecture

Status: draft, 2026-12-11. Phase 0 is done; phase 1 is under way.

bolt-issues is an issue tracker for teams whose agents do as much of the
work as the people do. It runs on Cloudflare: each organisation deploys
its own copy into its own account. Git hosting and CI are optional
modules. Most teams keep their own source host and connect it instead.

## 1. Principles

1. **Fast first.** Every list paints from the browser's cache before any
   request goes out. A change made anywhere, by a person, an agent, a pull
   request or CI, reaches every open tab in well under a second. An edit
   shows the moment it's made. §11 sets the budgets that enforce this.
2. **Agents are first-class.** Every operation is in the API with a
   permission and an agent annotation. Agents claim work under a lease,
   read acceptance criteria, tick them off, and every write records who
   made it and through what.
3. **Modules are opt-in, but designed in.** Git hosting, CI, GitHub and
   media are modules. They plug into a small set of ports (§7)
   that the core is built around from day one. A module is on when its
   Cloudflare bindings are configured, and the app works without any of
   them.
4. **Cloudflare only.** Workers, D1, Durable Objects, R2, Workflows,
   Containers and Artifacts. No other runtime to support.
5. **Ready for Iris.** The sync layer is shaped so Elysia's sync engine
   can replace its transport without touching pages or handlers (§5.5).
6. **Small and plain.** One Worker per deployment. No framework where a
   function will do.

## 2. Shape

One deployment is one Worker with static assets:

```
browser ──/assets, /*──▶ Workers Static Assets (the single-page app)
        ──/api/*──────▶ Worker: Elysia app
                          ├─ core routes (/api/v1/...)
                          ├─ module routes (git, ci, github, media, apps)
                          ├─ OAuth endpoints (/oauth/*, /.well-known/*)
                          └─ sync: pull (HTTP), poke (WebSocket → SyncRoom)
                        D1 (one database)
                        Durable Objects: SyncRoom per team; module DOs
                        R2, Workflows, Containers, Artifacts (modules)
```

The repo:

```
apps/
  worker/       the deployable Worker: composes core + enabled modules
  web/          Solid 2 single-page app
  cli/          `bolt`: login, issue commands, CI runner
packages/
  core/         domain: schema, issue service, sync, event log, ports
  api/          Elysia routes for the core, op() helper, permission macro
  auth/         people, sessions, OAuth server, device flow, tokens
  client/       typed client + sync store (the Iris seam)
  ui/           component kit
modules/
  git/          Git hosting on Cloudflare Artifacts: repos, PRs, merges
  github/       GitHub App: events in, PR status, check statuses out
  ci/           CI on Containers and self-hosted runners
  media/        files on R2: images, video, anything
  apps/         repositories that run: sandboxed pages and servers
executor/       the Executor app definition
docs/
```

Dependencies point one way: `modules/* → packages/core` (ports only),
`apps/* → everything`. Modules never import each other; they meet in the
event log (§6) and the ports (§7).

## 3. Stack

| Layer             | Choice                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| Runtime           | Cloudflare Workers                                                                                              |
| HTTP              | Elysia 2 (`elysia@2.0.0-rc.9`), compiled ahead of time for workerd (runtime code generation is forbidden there) |
| Validation        | Elysia's TypeBox `t`                                                                                            |
| Database          | D1, through Drizzle (`drizzle-orm/d1`)                                                                          |
| Realtime          | Durable Object with WebSocket hibernation                                                                       |
| Web               | Solid 2, TanStack Solid Router (no Start, no SSR), StyleX, Vite                                                 |
| Client            | Eden Treaty, typed from the Worker's `App`                                                                      |
| Config and deploy | `cf` with `cloudflare.config.ts`                                                                                |
| Tooling           | Bun workspaces, `bun test`, `bun check`, `bun fmt`                                                              |

No Effect.

## 4. Data

One D1 database. Each package or module owns its tables and its
migrations. The Worker applies pending migrations itself before the
first request in each isolate, so every deploy path works, button
included. Each migration runs as one D1 batch whose first statement
records it in `_migrations`: if two isolates race, the second insert
fails and its whole batch rolls back. drizzle-kit writes the SQL, and
`scripts/migrations.ts` turns it into `src/migrations.generated.ts` so
the Worker never reads files.

### 4.1 Core tables

```
users           id, email, name, avatar_url, role, created_at
teams           key PK, name, version, last_number, created_at
team_repos      team, repo (a repo ref: "github:acme/web", "git:web"), position
states          id, team, name, category, position, wip_limit
labels          id, team, name, color, description
projects        id, slug, name, summary, description, status, lead_id,
                start_date, target_date, created_by, created_at, updated_at
issues          id, team, number, title, body, state_id, priority,
                assignee_id, creator_id, agent_ready, parent_id, project_id,
                start_date, due_date, position, state_changed_at,
                created_at, updated_at, completed_at, version
issue_labels    issue_id, label_id
criteria        id, issue_id, text, done, done_by, position
comments        id, issue_id, body, author_id, via, created_at, edited_at
issue_events    id, issue_id, kind, actor_id, via, detail, created_at
links           issue_id, target, role, created_by, created_at
leases          issue_id PK, credential_id, holder_id, label, via,
                previous_state_id, claimed_at, expires_at
views           user_id, team, name, view            (last-used and saved)
tombstones      team, issue_id, version
mutations       id, user_id, version, created_at     (idempotency, 24 h)
events          seq, id UNIQUE, source, kind, subject, payload, at
event_cursors   consumer PK, seq
```

- Workflow `category` is `backlog | unstarted | started | review | done |
canceled`. Automation speaks categories; teams name states freely.
- `priority` is 0–4 (none, urgent, high, medium, low).
- `via` names the client a write came through: `web`, `cli`, an OAuth
  client's name (`Executor`), or `system`. Together with the lease label
  it gives "Claude Code (agent of Jane) via Executor".
- People are referenced by id only. The client loads the people list once
  and resolves names, so rows don't repeat emails.
- D1 allows 100 bound parameters per statement: chunk `IN (...)` lists at 50.

### 4.2 Links and refs

A link's `target` is a ref string:

| Ref                     | Meaning                                      |
| ----------------------- | -------------------------------------------- |
| `TEAM-12`               | another issue                                |
| `https://…`             | any URL                                      |
| `github:acme/web#12`    | a pull request, owned by the `github` module |
| `git:web#12`            | a pull request on our own Git hosting        |
| `github:acme/web@<sha>` | a commit                                     |

The prefix before `:` names the module that can describe the ref (§7.1).
`role` is `fixes | mentions | blocks | blocked_by | related | duplicate_of`.

## 5. Sync

### 5.1 Versions

Every team has a `version`. Every write that changes a team's issues
bumps it and stamps the touched rows with the new value, in the same D1
batch (a D1 batch is one transaction). Deleting an issue writes a
tombstone at the new version. This is the whole server-side model.

### 5.2 Pull

`GET /api/v1/sync/teams/:team?since=<version>` returns:

```
{ mode: "delta" | "snapshot", version, team, states, labels,
  issues: SyncedIssue[], deletes: id[], refs: RefStatus[] }
```

- `since` equal to `version`: nothing but metadata.
- `since` within 500 changed rows: the changed rows and tombstones.
- Otherwise: a snapshot of every open issue.

A `SyncedIssue` is an issue row with what lists need joined in: label
ids, link targets, the lease holder, sub-issue counts. Bodies and comments
aren't in it. `refs` carries the status of linked pull requests for chips,
from the modules that own them.

### 5.3 Poke

`GET /api/v1/sync/teams/:team/live` upgrades to a WebSocket held by that
team's `SyncRoom` Durable Object. The room has no state. After any write,
the Worker sends the room `{ version }` (plus a ref status when a pull
request moved), and the room forwards it to every socket. Tabs pull when
the version is newer than theirs. A missed poke costs nothing: tabs also
pull on reconnect and on focus. `ping`/`pong` is answered by the runtime
without waking the room.

### 5.4 Writes

Writes are ordinary API calls. Each may carry a `Mutation-Id` header,
which makes a retry safe, and each returns the team's new `version`. The
client keeps its optimistic copy of a row until a pull reaches that
version, or rolls it back if the write fails.

### 5.5 The client store and the Iris seam

`packages/client` has three parts:

```ts
// Where rows come from. Today: pull + poke. Later: Iris.
interface SyncSource {
	pull(team: string, since: number | null): Promise<TeamPull>;
	live(team: string, onVersion: (version: number) => void): () => void;
	mutate<T>(call: () => Promise<T & { version: number }>): Promise<T>;
}

// Where rows are kept between visits. IndexedDB, one database per user
// and team, row-level puts. Iris has no durable client cache, so this
// stays when Iris arrives.
interface Persister {
	load(team): Promise<Snapshot | null>;
	apply(change): Promise<void>;
}

// What pages read: a normalised Solid 2 store (byId, byNumber, openIds,
// closedIds), patched field by field so one edit re-renders one cell.
function teamStore(team: string): TeamStore;
```

Pages depend only on `teamStore`. When Iris ships, a second `SyncSource`
uses `treaty(app).use(live())`, server routes gain `live` and `touch`
annotations, and the pull endpoint and `SyncRoom` can go. Iris confirms an
optimistic write when it sees the write's offset come back on the stream.
Our `version` in each write response plays exactly that role, so nothing
above the source changes.

## 6. The event log

Things that happen outside an issue (a pull request opened, merged or
closed; a push; a CI result) go into one append-only table, `events`.
Every module and the core consume it at their own pace.

```
events(seq INTEGER PRIMARY KEY AUTOINCREMENT,
       id TEXT UNIQUE,      -- the source's event id: a redelivery is a no-op
       source TEXT,         -- "github", "git", "ci"
       kind TEXT,           -- "pr.opened", "pr.ready", "pr.merged",
                            -- "pr.closed", "pr.pushed", "push", "check"
       subject TEXT,        -- a ref: "github:acme/web#12", "git:web@main"
       payload TEXT,        -- JSON: title, body, draft, sha, check state...
       at TEXT)
event_cursors(consumer TEXT PRIMARY KEY, seq INTEGER)
```

- **Producers** append in the same batch as their own write: a webhook
  handler, the git module when a pull request changes, CI when a run
  finishes.
- **Consumers** are named functions that handle events in `seq` order and
  advance their cursor. They run right after a producer appends (in
  `waitUntil`) and again on the 1-minute cron. Every consumer is
  idempotent, so running twice is harmless. A consumer that throws stops
  at that event, records the error on its cursor, and tries again on the
  next drain. It never skips an event.
- **The core's consumer** is issue automation: it finds issue keys in a
  pull request's title and body, links them (`fixes` for "Fixes TEAM-12",
  `mentions` otherwise), and moves `fixes` issues forward. A draft goes to
  the first `started` state, ready for review to the first `review`
  state, and merged to the first `done` state, once no other open pull
  request fixes the issue. Automation never moves an issue backwards and
  never touches a done or canceled one.
- **CI consumes** `push` and `pr.pushed` to start runs.
- **Code hosts consume** `check` to show results (the git module stores
  them; the GitHub module posts commit statuses).

A new consumer starts from the end of the log, so turning a module on
doesn't replay history.

## 7. Ports and modules

### 7.1 Ports

The core defines three interfaces. Modules implement them.

```ts
/** Can describe refs with its prefix: PR chips and the Development panel. */
interface RefProvider {
	prefix: string; // "github", "git"
	parse(text: string): Ref | null; // "acme/web#12" → github:acme/web#12
	describe(refs: Ref[]): Promise<RefStatus[]>;
}

type RefStatus = {
	ref: Ref;
	url: string;
	title: string;
	state: "open" | "draft" | "merged" | "closed";
	checks?: {
		state: "pending" | "passing" | "failing";
		passed: number;
		total: number;
	};
	review?: { approvals: number; required: number; changesRequested: boolean };
	blockers?: string[]; // "Checks failing", "Needs approval"
};

/** A source host: short-lived Git credentials and how to start work. */
interface CodeHost {
	prefix: string;
	access(repo: string, mode: "read" | "write"): Promise<GitAccess>;
	startWork(
		issue: IssueKey,
		repo: string,
	): { branch: string; commands: string[] };
}

/** The log (§6). */
interface EventLog {
	append(batch: Writes, event: NewEvent): void;
	consumer(
		name: string,
		handle: (event: LoggedEvent) => Promise<void>,
	): Consumer;
}
```

### 7.2 Modules

```ts
export default defineModule<Env>({
	name: "github",
	requires: ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"],
	permissions, // its own, added to the core's
	migrations, // generated from its Drizzle schema
	// Each part is a factory over { env, db, auth, waitUntil }.
	routes: ({ auth }) => new Elysia().use(auth).post("/webhooks/github", …),
	refs: (ctx) => githubRefs(ctx), // RefProvider
	host: (ctx) => githubHost(ctx), // CodeHost
	consumers: (ctx) => ({ "github.checks": postCommitStatus(ctx) }),
	cron: async (ctx) => { … },
});
```

Durable Object, Workflow and Container classes can't be listed at
runtime: the Worker's entry exports them by name and
`cloudflare.config.ts` declares their bindings. A module's web pages live
beside it (`modules/github/web/`) and the web app registers them; the
Worker never bundles them.

The Worker lists every module. A module whose `requires` aren't all
present stays off: its routes return 404, its consumers don't run, and
`/api/v1/meta` doesn't list it, so the web app hides its pages.
`cloudflare.config.ts` is built from the same list, so turning a module
on means adding its bindings and deploying.

### 7.3 git: hosting on Cloudflare Artifacts

- One Artifacts namespace per deployment; one repo per project.
- Clones and fetches go straight to Artifacts with a short read token.
  Pushes to a pull request go through the Worker's smart-HTTP proxy,
  which allows exactly one update of `refs/pr/<n>/head` per request.
  Nobody holds a write token for `main`.
- Pull requests are `refs/pr/<n>/head` in the repo itself. Numbers come
  from a per-repo counter.
- Artifacts has no merge or ref API, so test merges, merges and tags run
  as Git commands in a container (`git-<repo>`), started by a Workflow.
  `main` only ever moves forward.
- Reviews are per head. An approval counts only from a session that
  couldn't push to the pull request, so an agent can review another
  agent's work but not its own.
- `cf.artifacts.repo.pushed` events go to a Workflow that records the push
  and appends `push` / `pr.pushed` to the log.
- Its web pages: repo browser, history and blame (from a commit index in
  D1), pull request list and page, checks.

### 7.4 ci: Containers and self-hosted runners

- A repo opts in with `.bolt/ci.json` on its default branch: steps,
  instance size, and which branches and pull requests trigger it.
- A run starts from a `push` or `pr.pushed` event, once per commit; a new
  push to a pull request cancels its previous run.
- A Workflow runs it. It first offers the job to self-hosted runners
  (`bolt runner`, connected over WebSocket to a `RunnerPool` Durable
  Object, matched by labels). Otherwise it starts a `ci-<repo>-<sha>`
  container. The runner reports back and the Workflow waits for that
  event (`waitForEvent`) instead of polling.
- Code comes from the repo's `CodeHost.access(repo, "read")`, so CI works
  the same on GitHub and on our own hosting.
- Logs and run records go to R2; the API serves a run, one step's log and
  its error lines.
- Results go into the log as `check` events.
- Containers run one image, built at deploy. A job that needs other tools
  uses a self-hosted runner.

### 7.5 github

A GitHub App per deployment. Webhooks (`pull_request`, `push`,
`check_suite`) become events. Installation tokens back `CodeHost.access`.
`describe` reads pull requests through the API with a short cache. It
consumes `check` events to post commit statuses.

### 7.6 media

Files in one R2 bucket, for apps, pages and issues, with no tie to Git.
[The guide](media.md) covers using it.

- Every upload is a version with its own id, stored at `files/<id>` and never
  changed. D1 holds which version a path serves, so replacing a file is one
  row, and a reader never sees half of one.
- `/media/<path>` serves the latest version, `?v=<id>` one of them forever.
  Uploads are PUTs to the same address. Both are outside Elysia, because
  their bodies are streams.
- A folder, the first part of the path, is private unless an admin makes it
  public. Without a session, a private file and a missing one answer the
  same 401.
- The type comes from the extension, never from the uploader. Anything that
  could run code is served with a sandboxing CSP, everything with `nosniff`.
- Deleting removes bytes before rows, so a failure leaves something to delete
  again rather than bytes nothing points to.

### 7.7 apps

Small apps served and run from repositories. [The guide](apps.md) covers using
them. The module reads repositories through the `CodeStore` port, which the Git
module implements and the Worker hands over.

- **A commit is the build.** `readSnapshot` works out from a commit's folders
  which files are public and which are the server, and what's wrong. That's a
  pure function of the commit's tree, so it's cached in R2 under the tree's id
  and no table holds it. Files are copied to R2 by their Git id the first time
  someone needs them.
- **Live is a lookup.** It's the pinned commit, or the tip of the default
  branch, read when someone opens the app. There's no deploy step and no push
  hook to miss.
- **Opening makes a session**, `/_app/<secret>/`, for one person, one commit
  and one set of data. D1 keeps only the secret's hash. The frame has an opaque
  origin and sends no cookies, so the address is the credential, and it's what
  the page's policy limits loads and calls to.
- **One `AppRunner` Durable Object per app** runs its servers as facets, each
  with its own SQLite database: `live`, and one for each commit someone tries.
  Code comes in through the Worker Loader with no network and one capability,
  `FILES`, a loopback entrypoint whose props name the app.
- **What the live facet runs changes when the app is opened, never per
  request.** Otherwise an old tab and a new one would restart it by turns. It's
  keyed on the server folder's id, so a commit that only changes the page
  doesn't restart it.
- Answers from an app's server keep an allowlist of headers. It can't set
  cookies on this site or loosen its page's policy.

## 8. API

- Everything is under `/api/v1`, in groups that become OpenAPI tags:
  `teams`, `issues`, `comments`, `criteria`, `links`, `leases`,
  `projects`, `labels`, `views`, `sync`, and one per module.
- Each group makes its `op()` with `operations("issues")`, and each route
  declares itself with it:

    ```ts
    .post("/issues/:key/comments", {
        ...op({
            id: "addIssueComment", // stable operationId: becomes the tool name
            summary: "Comment on an issue",
            description: "…written for agents…",
            permission: "issues.write",
            agent: "write", // read | write | destructive | hidden
        }),
        params: t.Object({ key: IssueKey }),
        body: t.Object({ body: CommentBody }),
    }, handler)
    ```

    `op()` sets the `permission` macro, which checks the caller before the
    handler runs and hands it a typed `actor`, and writes `operationId`,
    the tag, `x-permission` and `x-agent` into OpenAPI. `permission` may
    also be `"signed-in"` (any credential) or `"public"`.

- Reads are `GET`; writes are never `GET`. Agent gateways tell reads from
  writes by method.
- The spec is served at `/openapi.json` with a bearer security scheme and
  server URLs relative to the deployment.
- Path, query and body field names are unique within an operation, and
  unknown fields are refused (Elysia runs with `normalize: false`), so a
  typo fails instead of being dropped. Agents see one flat object.
  `checkContract(app)` checks these rules over every route; the Worker's
  tests fail on any break.
- Errors are problem details (`application/problem+json`) whose `detail`
  says what to do next, such as "TEAM-12 is leased by Claude Code (agent
  of Jane) until 14:05". Validation failures name the field and the fix:
  `"assigne" isn't a field of the body. Fields: title, assignee.`

## 9. Auth and agents

- **People** sign in with GitHub or Google (authorization code with
  PKCE) or an email code; `LOCAL_SIGN_IN` adds a form for development
  that only answers on localhost. A new person joins if they are the
  owner (`OWNER_EMAIL`: always an admin, never turned off, and so the way
  back in), invited, or at one of `ALLOWED_DOMAINS` with a verified
  address. A provider account links to the person with its address.
- **Sessions** are an HttpOnly, SameSite=Lax cookie whose signed claims
  (person, role) hold for five minutes, so most requests read no
  database. Past that the session row and the person are read again and
  the cookie reissued: a sign-out, role change or turned-off account
  lands within five minutes. A cookie on a write from another site
  (`Sec-Fetch-Site`, else `Origin`) counts as none. One secret,
  `AUTH_SECRET`, gives a separate HKDF-derived key per use (cookies,
  OAuth state, email codes).
- **Roles** are viewer, member and admin, each holding the permissions
  of the ones before (`issues.read`, `issues.write`, `teams.admin`,
  `people.admin`; modules add theirs). Sign-in lives under `/api/auth`,
  outside the API description; people are managed with `listPeople`,
  `invitePerson` and `updatePerson`, which agents can't call.
- **Personal access tokens** with scopes, sent as `Authorization: Bearer`,
  or as Git's password. The Worker checks them ahead of the sign-in adapter
  (`apps/worker/src/sign-in.ts`), so they work with all of them. The
  person's role and account are read on every use. Where accounts live
  elsewhere, the adapter's `recheck` asks about them every five minutes.
  Only a person makes and revokes tokens, never a token. They're how Executor connects to a
  self-hosted deployment, because Executor's OAuth discovery URL can't vary
  per instance yet.
- **Device authorization** (RFC 8628) for `bolt login` and runners.
- **OAuth 2.1 server**, for a hosted instance and for when Executor
  supports per-instance discovery: RFC 8414 metadata with an exact
  `issuer`, authorization code with PKCE S256, client self-registration
  (RFC 7591) and client ID metadata documents, refresh token rotation that
  rejects reuse with `invalid_grant`, `offline_access`, revocation (RFC
  7009), one RFC 8707 `resource` indicator, scopes mapped to permissions,
  and a consent screen. This part is `@cloudflare/workers-oauth-provider`
  (Cloudflare's own OAuth server for Workers, with client ID metadata
  documents built in), plugged into our sign-in and consent pages.
- **Everything else is ours and small**: GitHub and Google sign-in (direct
  calls to their token endpoints), email codes, signed session cookies,
  roles, tokens and the device grant, in `packages/auth` (about 1,600
  lines with sign-in, sessions and people; the device grant comes next).
  Tokens are 256 random bits, stored as plain SHA-256 hashes: nobody can
  guess one from its hash, and they don't depend on `AUTH_SECRET`. Email
  codes can be guessed, so theirs are peppered, and single-use through a
  conditional `UPDATE … RETURNING`.
- **Why not better-auth.** It covers all of this with less of our own
  code, but:
    - Its OAuth server was replaced in 1.6–1.7, and a critical
      refresh-token replay bug hit the old one in June 2026. Cloudflare's
      library is built for Workers and is the one Cloudflare maintains.
    - Client ID metadata documents, which Executor tries first, need a
      DNS-pinned fetch that Workers can't do, so with better-auth we'd
      offer client self-registration only.
    - It adds about 437 kB gzipped to the Worker, against 32 kB.
    - What it saves us (two social logins, email codes, cookies, tokens,
      device flow) is the easy part, and owning it keeps tokens, labels and
      leases in our own model.
- **`GET /api/v1/me`** returns the caller, their effective permissions and
  the token's label. Executor calls it to check an account.
- **Effective permissions** are the person's role intersected with the
  token's scopes, worked out on every request.
- **Leases hold work, bound to the credential that took them.** `claim`
  and `next` lease an issue to the caller's session or token for 30
  minutes and take an optional `label` ("Claude Code on laptop"). Any
  write to the issue through that credential renews the lease and is
  recorded with its label; claiming again renews it, so retries are safe.
  Nobody passes a lease token around, and the same person in a browser
  is a different credential, so their own edits aren't labelled as the
  agent's. `release` takes the holding credential, the person it works
  for, or `teams.admin`, and can move the issue in the same write. On
  expiry the cron puts the issue back in its previous state, unless a
  person moved it since or a link marks a pull request as `fixes`. This
  works the same through Executor, the CLI or plain HTTP.

## 10. Clients

### 10.1 Web

- A single-page app served as static assets. The Worker never runs for
  them.
- Routes are file-based (TanStack Solid Router). Links preload on hover.
  A route's config imports only small modules, because it ships on every
  page.
- The signed-in person and the enabled modules come from one boot call,
  cached in memory. Navigation makes no auth requests.
- Lists, boards, tables, the timeline and the calendar read `teamStore`.
  Long lists are virtual.
- The issue page draws its row from `teamStore` at once, then loads the
  body, criteria, comments and timeline.
- Keyboard first: `c` create, `j`/`k` move, `enter` open, `s`/`p`/`a`/`l`
  for state, priority, assignee and labels, `/` filter, `⌘K` commands.

### 10.2 CLI (`bolt`)

- `bolt login` (device authorization). Tokens go in the OS keychain, or a
  0600 file where there's none.
- `bolt issue list | show | create | edit | comment | next | claim |
check | release | link | attach`, all with `--json`. Text output ends
  each issue with its URL.
- `bolt runner` runs CI jobs for a deployment (§7.4).
- A single Bun-compiled binary per platform. The API client is Eden,
  typed from the Worker.

### 10.3 Executor

Agents connect through Executor (executor.sh). We don't ship an MCP server
of our own. `executor/` holds our Executor app, written the way the
catalog's Gitea app is:

- The account holds the deployment's URL (`instance`, a plain field) and a
  personal access token, so one app serves every deployment. `health`
  calls `GET /api/v1/me`.
- At load, the app fetches the deployment's `/openapi.json` (cached for a
  few minutes) and reads `x-agent`. `read` operations become queries, the
  rest mutations. `hidden` operations are dropped, and `destructive` ones
  always ask for approval.
- Router `instructions` and a `skills/workflow/SKILL.md` carry the agent
  loop: `next` to lease work, read the criteria, `check` them off, link
  the pull request, `release`. Pass a `label` when leasing.
- Its `fetch` wrapper adds `X-Executor-Account-Id`, which the server
  records next to the token's label.

Listing: first publish it to Explore (executor.sh/explore, self-serve from
an Executor Cloud org, as `@<verified-domain>/bolt-issues`), then open a
pull request adding it to the official catalog
(`UsefulSoftwareCo/executor-apps`).

## 11. Speed budgets

**Today** was measured on the current tracker on 2026-12-11: production,
headless Chromium, 5 runs each, medians with p90 in brackets. The session
was a read-only agent's, whose sign-in costs the server slightly more
than a person's, and every figure includes one machine's connection to
Cloudflare.

**Provisional target** is a judgment call, not a measurement. Each one's
basis is in the last column. Once the new app draws real lists, the same
measuring script runs against it, locally and on a test deployment, and
each target is reset to that result plus headroom. Local runs have no
real network, so the CI check compares local against local, never
against these production figures.

| Measure                            | Today                             | New app, local                   | Provisional target       | Basis                                                              |
| ---------------------------------- | --------------------------------- | -------------------------------- | ------------------------ | ------------------------------------------------------------------ |
| Team list, first visit, to 10 rows | 1059 ms (1179)                    | 187 ms (190)                     | ≤ 600 ms                 | Estimate: shell from the edge, ~64 kB of script, one snapshot pull |
| Team list, reload, to 10 rows      | 667 ms (686)                      | 79 ms (83)                       | ≤ 150 ms                 | Guess: cached scripts, paint from IndexedDB before any request     |
| Home → team list, in the app       | 78 ms (81)                        | not measured                     | ≤ 50 ms                  | Drawn from memory; 50 ms is the usual "instant" line               |
| List → issue page, in the app      | 76 ms (121)                       | 46 ms (48)                       | ≤ 50 ms (≤ 80)           | Same, once the issue page reads the store                          |
| Optimistic edit on screen          | not measured                      | not measured                     | 1 frame                  | The edit patches the store before the request                      |
| Another tab's write on screen      | not measured                      | 57 ms (89)                       | ≤ 300 ms p95             | Guess; never measured on today's tracker                           |
| Delta pull, round trip             | 41 ms (49), 3.1 kB                | not measured                     | ≤ 40 ms                  | Today's, rounded down; arbitrary                                   |
| Snapshot pull                      | 45.7 kB for ~50 open, ~900 B each | 101 kB for 200 open, ~505 B each | ≤ 150 ms, ≤ 30 kB per 50 | Guess: people as ids instead of names and emails                   |
| Live socket open after navigation  | 2.6–3.5 s to first frame          | not measured                     | ≤ 500 ms                 | Guess: open it alongside the pull                                  |
| JavaScript on first visit          | 832 kB over 223 files             | 64 kB gzipped                    | ≤ 150 kB gzipped         | Rule of thumb                                                      |

**New app, local** was measured on 2026-12-11 with the same method
against the production build served by `cf dev` on this machine, with
200 open issues seeded (5 runs, medians with the worst in brackets).
There's no network in it, so it's a floor, not a prediction: the targets
get reset from a test deployment.

What the numbers say:

- In-app navigation is already fast; the issue page is the one view not
  drawn from the store, which is its p90.
- First visits and reloads are slow because of server rendering and the
  script weight, not the data: the largest chunk on the issues page is
  615 kB of map code it never uses. A static shell with immutable assets
  and a cache-first paint removes both.
- The live socket opens seconds after the rows paint. Open it as soon as
  the team is known, in parallel with the pull.
- The open-issue count in the team header (51) and the live page (49)
  disagreed in the same window. The new app computes both from the one
  store.

## 12. Order of work

0. Repo, toolchain, deploy skeleton (Worker, static app, D1, SyncRoom,
   self-applying migrations), and today's speed measured. Done
   2026-12-11, except a first real deploy.
1. Core: schema, issue service, event log and ports, sync, API and
   OpenAPI, people sign-in, the client store, and the list, board and
   issue pages. Done so far: everything up to the API (36 operations,
   leases included), people sign-in, the client store, the list page
   and a first issue page. Left: the full issue page, the board, creating
   issues.
2. Agents: personal access tokens, device flow, `bolt` with the
   issue commands, the Executor app on Explore. The full OAuth server
   follows when a hosted instance or Executor needs it.
3. Code hosts: the github module, then the git module on Artifacts.
4. CI: the engine, Containers, self-hosted runners.
5. Media, projects and progress, the timeline and calendar,
   saved views.

## 13. Open

- Ask Executor upstream for per-account OAuth discovery and for an
  invocation's session id in the app context. Either would improve
  sign-in or attribution.
- Product name. `bolt-issues` is the working name and npm scope.
- The Worker bundle is 716 kB minified (192 kB gzipped) with 36
  operations and sign-in. At 27 operations it was 666 kB: TypeBox about 150 kB once its 39 other languages are cut at
  build time, Elysia 191 kB, Drizzle 103 kB, and 101 kB of
  ahead-of-time compiled routes (about 3.5 kB each). Elysia still pulls
  in TypeBox's type builders and Elysia's own type module at runtime;
  worth a look with Elysia upstream before the bundle grows further.
- `@tanstack/router-plugin` has no 2.x yet; 1.170 works with Solid Router
  2.0 RC but pulls a second `router-core`. Move when 2.x ships.
