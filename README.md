# Kuau

Developer tools for people and agents that run in your own Cloudflare
account. Pick the ones you want: issues, Git hosting, media and small apps.
You own the code, the data and the bill.

**It only runs on Cloudflare.** A deployment is one Worker with a D1 database,
and each tool adds the Cloudflare services it needs. There's no other host to
support and no central service to sign up for.

- [Try the demo](https://issues.peculiarnewbie.com/) of the issue tracker
- [Get started](docs/quickstart.md) on your own machine, with no account
- [Deploy](docs/deploy.md), or [have an agent do it](docs/deploy.md#deploy-with-an-agent)

Kuau is named after a bird. The repository still has its old name,
`bolt-issues`.

## Pick your tools

| Tool                        | What you get                                                                                      | Runs on                              | Needs                          |
| --------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------ |
| [Issues](docs/workspace.md) | Teams, boards, timelines and live updates. Agents lease work, tick off criteria and hand it back. | D1, Durable Objects                  |                                |
| [Git](docs/git.md)          | Repositories, history, blame, pull requests and reviews.                                          | Artifacts, D1                        |                                |
| [Media](docs/media.md)      | Files with an address that follows the latest upload and one that never changes.                  | R2, D1                               |                                |
| [Apps](docs/apps.md)        | Repositories that run. A push is live, with an optional server and its own database.              | Dynamic Workers, Durable Objects, R2 | Git, and the Workers Paid plan |

Every tool shares sign-in, [access tokens](docs/sign-in.md#access-tokens), one
[HTTP API](docs/api.md) and its OpenAPI document. A tool you leave out isn't in
the build: no routes, no tables, no pages. You can add it later.

## Use only a part

You don't have to adopt the app. These work in a project of your own today,
and a test installs each one outside this repository. They aren't on npm yet.

| Part                                                                 | What it is                                                                              | Check it                |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------- |
| [Issues engine](examples/embedded-issues/README.md)                  | Every issue operation as a function, inside your Worker, with your sign-in and your D1. | `bun run test:embedded` |
| [Sync cache](examples/embedded-issues/README.md#use-the-cache-alone) | Confirmed rows and pending edits, with no framework or transport.                       | `bun run test:embedded` |
| [Component library](packages/ui/README.md)                           | Solid 2 controls and StyleX themes.                                                     | `bun run test:ui`       |
| [Sign-in](docs/sign-in.md#use-your-applications-accounts)            | Your application's accounts in place of the built-in ones.                              |                         |

The web app is built with Solid. `KUAU_UI=react` builds a second one on the
same API and client. It's there to show that you can bring your own frontend:
Solid is the one we develop.

## For agents

Agents use the same operations as people, with
[a token of their own](docs/agents.md). A deployment serves `/openapi.json`
for its installed API, `/llms.txt` for the guide index and `/docs/agents.md`
for the workflow.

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
is the default for existing installations. Set `KUAU_TOOLS` on the build
command or edit `defaultTools` in your deployment checkout.

```sh
KUAU_TOOLS=none bun run dev
KUAU_TOOLS=none bun run --cwd apps/worker deploy:dry-run
KUAU_TOOLS=issues bun run --cwd apps/worker deploy:dry-run
```

Both dry runs build the browser and Worker together. Restart development
after changing the selection. A typo fails the build. The generated Wrangler
configuration uses the default selection. If you maintain a different
default, regenerate it with `bun run cf:config`.

- `none` keeps D1, sign-in, people management and metadata. A fresh database
  gets no tables for any tool.
- `issues` adds the issue tracker, sync room and scheduled work. Without the
  `SYNC_ROOM` binding the Worker logs what's missing and hides the tool.
  A missing `DB` binding returns 503.
- `git` adds [repositories and pull requests](docs/git.md) on Artifacts.
- `media` adds [file storage](docs/media.md) in an R2 bucket.
- `apps` runs [small apps](docs/apps.md) straight from their repositories. It
  needs `git` too, and the Workers Paid plan.

Put commas between the ones you want, like `KUAU_TOOLS=issues,media`.

Keep the same D1 database when toggling Issues. The first request applies
pending migrations. For the original combined schema the Worker checks the
baseline tables and indexes, records equivalent split migration IDs and
keeps the original ledger. Turning Issues off leaves existing data in D1.
Re-enabling it reconnects to that data.

```sh
bun run test:site                # the public site in Chromium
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
`.dev.vars` for local development. With `KUAU_INSTALL`, the owner, allowed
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
