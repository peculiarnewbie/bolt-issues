# bolt-issues

An open-source issue tracker for people and agents, deployed in your own
Cloudflare account. Browsers keep a local copy and sync changes. Agents
can lease work, read acceptance criteria and record progress.

**Start here.** Try the [interactive demo](https://issues.peculiarnewbie.com/)
or [deploy with an agent](https://issues.peculiarnewbie.com/docs/deploy#deploy-with-an-agent).
For local development, follow the [quickstart](docs/quickstart.md), then explore
the [workspace](docs/workspace.md), [agent workflow](docs/agents.md)
and [HTTP API](docs/api.md).

With Issues enabled, `/` opens an interactive example for signed-out
visitors and the team directory for signed-in users. Open `/welcome` to
try the example at any time. Demo changes stay in the browser and reset
when you leave. The sidebar links to `/docs`. Agents can fetch `/llms.txt`
for the guide index, `/docs/agents.md` for plain Markdown and
`/openapi.json` for the installed API. The deployment's existing access
policy applies to these pages and files.

**Deploy to your Cloudflare account.** Follow the [operator guide](docs/deploy.md)
or ask your agent to use the [deployment skill](.agents/skills/deploy-bolt-issues/SKILL.md).
The agent asks which account, Worker name and owner email to use. Both
paths use the pinned Cloudflare CLI. `bun install --frozen-lockfile`
installs it locally. No global `cf` install is required. Run
`bun run cf --version` to verify the CLI and `bun run cf whoami` to
check the active login.

**Available today.** Build an empty installation or enable Issues.
The team overview shows open work, progress, review, agent readiness and
your assignments. Open a team to filter work, save private views or manage
labels. Choose a list, table, board, calendar or timeline. Each issue has editable
properties, sub-issues, acceptance criteria, comments and history.

Use `Ctrl+K` or `⌘K` to find an issue across teams, including closed work.
In a team list, press `/` to filter locally and `c` to create an issue.
Use `j` and `k` in lists and tables to move between rows, then `Enter` to open.
The [original architecture](docs/architecture.md) describes the domain
and its performance goals.

**Embed Issues.** The [working example](examples/embedded-issues/README.md)
uses a host's own sessions, D1 and UI. Run `bun run test:embedded` to install
the packed libraries outside the workspace and exercise them on local D1.

**Reuse the UI.** [The component library](packages/ui/README.md) supplies
Solid 2 controls and StyleX themes independently of the issue tracker.
Run `bun run test:ui` to test a packed install in another app.

**Planned.** Add optional Git hosting and CI alongside Issues.
The [full redesign](docs/redesign.md) covers independent installs, Cloudflare
Access, integration contracts and the migration plan.

## Develop

Start with Git, Bun 1.4.5 and Node.js (for example, 24.22.0). Bun runs
the project scripts. The Cloudflare CLI needs Node.js to load
`cloudflare.config.ts` for local development and deployment.

```sh
git clone https://github.com/peculiarnewbie/bolt-issues.git
cd bolt-issues
bun install --frozen-lockfile
bun run dev        # open http://localhost:5173
bun check && bun test
```

`bun run dev` turns on local sign-in: any address, on this machine only.
The first person to sign in is an admin.

## Choose tools

[One selection](apps/selection.ts) drives the browser entry, Worker routes,
OpenAPI document, bindings, scheduled jobs and database migrations. Issues
is the default for existing installations. Set `BOLT_TOOLS` on the build
command or edit `defaultTools` in your deployment checkout.

```sh
BOLT_TOOLS=none bun run dev
BOLT_TOOLS=none bun run --cwd apps/worker deploy:dry-run
BOLT_TOOLS=issues bun run --cwd apps/worker deploy:dry-run
```

Both dry runs build the browser and Worker together. Restart development
after changing the selection. A typo fails the build. The generated Wrangler
configuration uses the default selection. If you maintain a different
default, regenerate it with `bun run cf:config`.

- `none` keeps D1, sign-in, people management and metadata. Its landing page
  makes no API calls. A fresh database gets no Issues tables or sync room.
- `issues` adds the issue tracker, sync room and scheduled work. If the
  Worker lacks `SYNC_ROOM`, it logs the missing binding, withholds Issues
  grants and hides the tool from `/api/v1/meta` and `/openapi.json`.
  A missing `DB` binding returns 503.
- `git` adds repositories and pull requests on Cloudflare Artifacts.
- `media` adds [file storage](docs/media.md) in an R2 bucket.
- `apps` runs [small apps](docs/apps.md) straight from their repositories. It
  needs `git` too, and the Workers Paid plan.

Put commas between the ones you want, like `BOLT_TOOLS=issues,media`.

Keep the same D1 database when toggling Issues. The first request applies
pending migrations. For the original combined schema the Worker checks the
baseline tables and indexes, records equivalent split migration IDs and
keeps the original ledger. Turning Issues off leaves existing data in D1.
Re-enabling it reconnects to that data.

```sh
bun run test:profiles            # each build, local D1 and R2, upgrade and retries
bun run test:profiles --browser  # also exercise the built app in Chromium
```

Set `CHROMIUM_PATH` if Chromium or Google Chrome is outside your PATH.
Both commands finish with an Issues build. The tests use temporary storage
and require no Cloudflare credentials.

## Retry a write

Send a unique `Mutation-Id` header on any write under `/api/v1`. Use 1–128
visible ASCII characters without spaces. A UUID works. After a lost response,
repeat the same request with the same credential and ID within 24 hours.
The server checks current permissions and returns the original result,
including any allocated key and version. Reusing an ID with different input
for that operation returns 409. A failed batch leaves no receipt.

The scope includes the user, credential and operation. After 24 hours the
same ID can start a new write. Use a new ID for a new action, including a
lease renewal. Omitting the header keeps the original behavior.

## Sign-in

People sign in with GitHub, Google or an email code. A deployment can use
[Cloudflare Access](docs/deploy.md#option-cloudflare-access) or
[its own application's accounts](docs/sign-in.md) instead. The settings below
are for the built-in sign-in. Use Worker secrets for credentials and
`.dev.vars` for local development. With `BOLT_INSTALL`, the owner, allowed
domains and address come from that file. The built-in sign-in requires
`AUTH_SECRET` and enables each method when its variables are set.

| Variable                                   | What it does                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`                              | Signs sessions and hashes codes. At least 32 random characters: `openssl rand -base64 32`. Changing it signs everyone out.               |
| `OWNER_EMAIL`                              | The owner: always an admin, never turned off. Set it before the first sign-in, and to get back in if nobody else can.                    |
| `ALLOWED_DOMAINS`                          | Comma-separated. Anyone with a verified address at these domains joins as a member. Everyone else needs an invite.                       |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Sign in with GitHub. Create an OAuth app with the callback `https://<your host>/api/auth/github/callback`.                               |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Sign in with Google. Create an OAuth client with the redirect URI `https://<your host>/api/auth/google/callback`.                        |
| `EMAIL_FROM`                               | Email codes, sent from this address. Also add a `send_email` binding named `EMAIL` (Cloudflare Email Service) to `cloudflare.config.ts`. |
| `PUBLIC_URL`                               | The address people use, when it differs from what the Worker sees.                                                                       |

People make access tokens for agents, scripts and Git on the **Access tokens**
page ([how they work](docs/sign-in.md#access-tokens)).

Admins invite people and change their roles with the `invitePerson` and
`updatePerson` operations; a People page is still to come.

## License

MIT
