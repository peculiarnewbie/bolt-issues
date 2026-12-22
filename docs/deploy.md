# Deploy Issues with cf

Deploy a private workspace in your own Cloudflare account.
The [Issues project](https://github.com/peculiarnewbie/bolt-issues)
installs the [Cloudflare CLI](https://developers.cloudflare.com/cf/)
locally. **You don’t need to install `cf` globally.**

## Deploy with an agent

Paste this into a coding agent with terminal access, even in an empty
directory. It will check your local tools before connecting to Cloudflare.

```text prompt
Deploy Issues to my Cloudflare account. Check Git, Bun and Node.js first. Help me set up any missing tools. Clone https://github.com/peculiarnewbie/bolt-issues.git if needed.

Follow .agents/skills/deploy-bolt-issues/SKILL.md and docs/deploy.md. In the project root, use `bun install --frozen-lockfile` to install the pinned cf CLI. Check `bun run cf --version`, then `bun run cf whoami`. Let me sign in if needed.

Check whether I already have Issues deployed on Cloudflare. Ask me which Cloudflare account, Worker name and owner email to use, how people should sign in, and whether I want a custom domain. Ask only for missing or ambiguous details.

Preserve existing data on upgrades. Show me the dry run before deploying, then verify access and give me the URL.
```

The [deployment skill](../.agents/skills/deploy-bolt-issues/SKILL.md) walks
the agent through setup and verification. Keep login codes and tokens in
your browser or CLI. Follow the steps below if you prefer to deploy manually.

## Set up the CLI

Install [Git](https://git-scm.com/downloads), [Bun](https://bun.sh/) 1.4.5
and [Node.js](https://nodejs.org/en/download) (for example, 24.22.0).
Bun installs the dependencies and runs the scripts. The Cloudflare CLI
uses Node.js to load `cloudflare.config.ts` during local development and
deployment. The deployed app runs on Cloudflare Workers.

If you already have the source, open the project root and skip the first
two commands.

```sh
git clone https://github.com/peculiarnewbie/bolt-issues.git
cd bolt-issues
bun install --frozen-lockfile
bun run cf --version
```

If `cf` alone says “command not found”, use `bun run cf` from the project
root. It runs the local copy even if you have another version installed
globally. If the build says it cannot load `cloudflare.config.ts` on Bun,
check `node --version` in the same terminal. The CLI version check can
succeed even when Node.js is missing.

## 1. Inspect the account

Run `bun run cf whoami` to see which accounts you can access. If you
need to sign in, run `bun run cf auth login`, finish in your browser and
repeat `bun run cf whoami`.

Check whether this account already hosts an Issues workspace. For an
upgrade, reuse the Worker name and database ID from your existing
`BOLT_INSTALL` file. For a new workspace, choose a Worker name and the
owner’s email address. The following commands use the name you enter.

```sh
printf 'Worker name: '
read -r WORKER_NAME
bun run cf workers get "$WORKER_NAME"
bun run cf d1 list
```

Confirm the account, its Workers subdomain and the owner address. Check
all pages of results. A Worker 404 is expected on a fresh install. Resolve
permission errors before provisioning. The standalone deployment uses one
Worker with static assets, D1, a sync Durable Object and a scheduled
handler. Usage belongs to the selected account.

For an existing Worker, record its current hostname, D1 UUID, durable
namespace, selected tools, identity adapter and traffic assignment. Run
`bun run cf workers deployments list --worker "$WORKER_NAME"` and save
the current `deployments[0].versions` array outside the checkout. Preserve
intentional traffic splits. Check the database recovery point and review
generated migrations before upgrading.

## 2. Choose how people sign in

The built-in sign-in is the default. Use
[Cloudflare Access](#option-cloudflare-access) to protect the whole hostname
instead, or [your own application's accounts](sign-in.md). An existing
installation keeps the one it has: its people are tied to it.

Make a private file outside the checkout. Set `BOLT_INSTALL` to its absolute
path, for example `export BOLT_INSTALL="$HOME/.config/bolt-issues/install.json"`.
These fields are identifiers. Keep all passwords, session cookies and
client secrets out of this file.

```json
{
	"name": "WORKER_NAME",
	"accountId": "ACCOUNT_ID",
	"ownerEmail": "OWNER_EMAIL",
	"allowedDomains": []
}
```

The owner is always an admin. Anyone with a verified address at a domain in
`allowedDomains` joins as a member. Everyone else needs an invite. To use a
custom domain, add `"publicHostname": "issues.example.com"`, an unused
hostname in an active zone on the same account. It then becomes the only
address. Without it, the app is at the Worker's `workers.dev` address.

An existing install also needs its original top-level `databaseId` UUID.

### Set up a sign-in method

Turn on at least one, using the app's final address as `HOSTNAME`:

- **GitHub:** create an [OAuth app](https://github.com/settings/developers)
  with the callback `https://HOSTNAME/api/auth/github/callback`.
- **Google:** create an [OAuth client](https://console.cloud.google.com/apis/credentials)
  with the redirect `https://HOSTNAME/api/auth/google/callback`.
- **Email codes:** see `EMAIL_FROM` in the [README](../README.md#sign-in).

Put the secrets in a private file outside the checkout. Leave out the
methods you don't use. Make `AUTH_SECRET` with `openssl rand -base64 32`.

```json
{
	"secrets": {
		"AUTH_SECRET": { "type": "secret_text", "text": "RANDOM_VALUE" },
		"GITHUB_CLIENT_ID": { "type": "secret_text", "text": "CLIENT_ID" },
		"GITHUB_CLIENT_SECRET": {
			"type": "secret_text",
			"text": "CLIENT_SECRET"
		}
	}
}
```

The Worker has to exist first, so send it right after the first deployment
in section 3. Until then nobody can sign in. Delete the file afterwards.

```sh
bun run cf workers secrets bulk-edit --worker "$WORKER_NAME" --file SECRETS_FILE
```

Use `--file`. With `--body`, `bun run` prints the whole command, secrets
included. For 10 to 20 seconds afterwards the API may answer 404 with
`error code: 1042` while Cloudflare switches versions. Wait, then try again.

**A deployment with no method has no way in**, for the owner too:
`GET /api/v1/meta` then shows `"signIn": []`. Access tokens don't help, because
only someone who is signed in can make one.

Changing `AUTH_SECRET` later signs everyone out.

### Option: Cloudflare Access

Access stops every request before it reaches the app. This adapter admits
one owner and optional read-only agents. Agents that write, and Git, need
[one more step](#agents-and-git-behind-access).

Use the exact production hostname shown by Cloudflare. Create or reuse a
[self-hosted Access application](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
for that hostname. Worker-wide Access blocks the WebSocket upgrade needed
by the issue list. Preview URLs are disabled by this project. Keep other
routes off or separately protected.

```sh
bun run cf zero-trust organization get
bun run cf zero-trust identity-providers list
bun run cf zero-trust access applications list
```

For an account with Zero Trust and a configured identity provider, this
is a template for a **new** application. Replace `WORKER_NAME`,
`WORKER_HOSTNAME` (the full address without `https://`), `PROVIDER_ID`
and `OWNER_EMAIL` before running it. Inspect the returned domain,
audience and policy.

```sh
bun run cf zero-trust access applications create --body '{
  "type":"self_hosted", "name":"WORKER_NAME",
  "domain":"WORKER_HOSTNAME",
  "allowed_idps":["PROVIDER_ID"], "app_launcher_visible":false,
  "policies":[{"name":"Owner","precedence":1,"decision":"allow",
    "include":[{"email":{"email":"OWNER_EMAIL"}}]}]
}'
```

In the install file, replace `ownerEmail` and `allowedDomains` with an
`access` section. Populate it from the inspected account, organization and
Access application.

```json
{
	"name": "WORKER_NAME",
	"accountId": "ACCOUNT_ID",
	"access": {
		"hostname": "WORKER_HOSTNAME",
		"issuer": "https://example.cloudflareaccess.com",
		"audience": "APPLICATION_AUD",
		"ownerEmail": "OWNER_EMAIL",
		"readers": []
	}
}
```

The Worker verifies [signed application assertions](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
It binds a person to the issuer and subject and grants admin only to the
configured owner. Other people are denied in this initial adapter.
A directory invite alone cannot grant Access. An existing email attached
to another local ID requires deliberate identity migration. Keep cookie
installations on their original sign-in configuration until then.

#### Optional public landing page

Behind Access, to publish the landing page, interactive demo and documentation, add the
top-level field `"publicHostname": "issues.example.com"` to the install file.
Choose an unused hostname in an active zone on the same account. Check DNS,
Worker routes and Access applications first. Leave `access.hostname` set to
the protected workspace on `workers.dev`.

The deployment attaches the custom domain to the same Worker. Static
pages on that domain are public. **Sign in** and private links open the
Access workspace. The API and sync endpoint accept only the protected
hostname. Verify the landing page opens in a clean browser, the sign-in
link reaches Access, and the public domain returns 401 for `/api/v1/me`
and `/openapi.json`. Use the protected origin for authenticated requests.

#### Optional read-only agents

Give each reader its own [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).
For a short-lived test on a new installation, restrict local file permissions
and capture the one-time response outside the checkout.

```sh
umask 077
token_file=$(mktemp)
bun run cf zero-trust access service-tokens create \
  --name "$WORKER_NAME verification" --duration 1h > "$token_file"
```

Use the token **UUID** in a Service Auth policy on this application. The
inline policy shape is
`{"name":"Reader","decision":"non_identity","precedence":1,"include":[{"service_token":{"token_id":"TOKEN_UUID"}}]}`.
Keep the owner Allow rule with its own precedence. Inspect existing policies
before changing them. Put the token **client ID** ending in `.access` into
`access.readers` in the install file. The secret stays with the agent.

Send the client ID and secret as `CF-Access-Client-Id` and
`CF-Access-Client-Secret` on every request. Verify `GET /api/v1/me` returns
only `issues.read`, `GET /api/v1/teams` works and a write is denied with 403.
For a non-mutating denial probe send `POST /api/v1/teams` with an empty
JSON object. The adapter rejects the method before validation. At the end,
remove the test policy, remove the client ID on upgrade, delete the temporary
token with `bun run cf zero-trust access service-tokens delete TOKEN_UUID`
and delete its local secret file. Recheck anonymous denial.

#### Agents and Git behind Access

An [access token](sign-in.md#access-tokens) says who is calling, but Access
still stops the request first. There are these ways through:

- **An agent that can set headers** sends its Access service token's two
  headers together with `Authorization: Bearer TOKEN`. The access token
  decides what it may do, so its service token doesn't need to be in
  `access.readers`. It does need a Service Auth policy.
- **Git** only sends a username and password. In the Access application, open
  **Destinations**, then **Public path overrides**, and
  [add the pattern](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/#make-specific-paths-public)
  `/api/git/*`. The app then asks for an access token there itself, and answers 401 to
  everything else.

- **Files anyone can open** need an override too: `/media/FOLDER/*` for each
  public [media](media.md) folder. Don't open all of `/media/*`: Access
  wouldn't tell the app who is signed in there, and private files would stop
  opening.

- **Apps** need `/_app/*` open. An [app's](apps.md) page has no cookies to show
  Access. Its address carries a secret of its own instead, and the Worker
  refuses any address without one.

Leave every other path protected. After adding the override, check that
`git ls-remote https://HOSTNAME/api/git/web.git` asks for a password, and that
`/api/v1/me` still goes to Access. Access doesn't log requests to public paths.

Pushes pass through the Worker, so one push can't be larger than your
Cloudflare plan's [request body limit](https://developers.cloudflare.com/workers/platform/limits/)
(100 MB on Free and Pro).

### Git hosting

To host repositories, put `git` in `BOLT_TOOLS`, like `BOLT_TOOLS=issues,git`.
They live in [Artifacts](https://developers.cloudflare.com/artifacts/), in a
namespace named after the Worker. The dry run then also shows ARTIFACTS. Keep
`git` in every later deployment. [The Git guide](git.md) covers using it.

### Media

To store files, put `media` in `BOLT_TOOLS` in the next section, like
`BOLT_TOOLS=issues,media`. The first deployment makes an R2 bucket named after
the Worker, ending in `-media`. If the account has never used R2, turn it on
once in the dashboard first. The dry run then also shows MEDIA. Keep `media`
in every later deployment. Leaving it out hides the files without deleting them.

### Apps

To run [apps](apps.md), put `git` and `apps` in `BOLT_TOOLS`, like
`BOLT_TOOLS=issues,git,media,apps`. They use
[Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/), which
need the Workers Paid plan. The first deployment makes an R2 bucket ending in
`-apps`, and the dry run also shows APPS, APP_RUNNER and LOADER. Keep both
tools in every later deployment: the apps' databases belong to APP_RUNNER.

Each app server that runs on a given day counts as one Dynamic Worker, for each
version of it. The plan includes 1,000 a month and charges $0.002 for each one
after that, plus the usual
[requests and CPU time](https://developers.cloudflare.com/dynamic-workers/pricing/).
Apps without a server cost nothing extra.

The bucket's `files/` and `snapshots/` folders hold copies of what's in the
repositories, and are made again when they're missing. `data/` holds what apps
saved: don't delete it.

## 3. Check and deploy

```sh
export BOLT_TOOLS=issues   # or the tools you chose, like issues,git,media
bun check
bun test
bun scripts/migrations.ts --check
bun scripts/cloudflare-config.ts --check
bun run test:profiles --browser
bun run --cwd apps/worker deploy:dry-run
```

Set `CHROMIUM_PATH` if Chromium is outside PATH. The local tests use
disposable databases. The dry run should show DB and RELEASE, with OWNER_EMAIL
and ALLOWED_DOMAINS, or ACCESS_POLICY behind Access. Each tool adds its own:

| Tool     | Bindings                 |
| -------- | ------------------------ |
| `issues` | SYNC_ROOM                |
| `git`    | ARTIFACTS                |
| `media`  | MEDIA                    |
| `apps`   | APPS, APP_RUNNER, LOADER |

Inspect the name, exact account and pinned database
in the generated Cloudflare build output. The checked-in Wrangler file
always omits the private installation settings.

For an authorized deployment run the following with the same environment.
It stops if `BOLT_INSTALL` isn't set, so it can't replace another Worker that
has the default name.

```sh
bun run --cwd apps/worker deploy --tag release-1
bun run cf workers get "$WORKER_NAME"
bun run cf workers deployments list --worker "$WORKER_NAME"
bun run cf d1 list
```

Both deployment commands rebuild the assets and compile Elysia. On first
deployment `cf` provisions the named D1 database. Record its UUID as
`databaseId` in the same install file before the next run. Keep the name,
bindings and hostname stable. If a command stops partway, inspect what was
created before retrying. A dry run cannot establish account permissions.

## 4. Verify, upgrade and roll back

In a clean session, confirm that `/api/v1/me` answers 401. Sign in as the
owner and check that you are an admin. Behind Access, also confirm on the
protected hostname that the home page and `/openapi.json` require it. Check
`/api/v1/meta` for `issues`, the sign-in methods and the deployed `versionId`. The
[version binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/)
reports the version actually serving the request.

The optional live test works behind Access only. It requires an authorized owner session and permission
to create one Demo team and issue. Use `cf access login` with cloudflared
installed. The test consumes the login privately and checks two isolated
browser contexts for a matching socket message and a visible edit.
Alternatively set `BOLT_BROWSER_STATE` to a private Playwright storage-state
file containing only the approved Access login. Delete it after testing.
Replace `WORKER_HOSTNAME` below with the protected hostname in your install file.

```sh
bun run cf access login https://WORKER_HOSTNAME
bun run test:live --create-demo
export BOLT_TEST_ISSUE="ORIGINAL_ID_PRINTED_ABOVE"
```

For an upgrade, repeat section 3 from the new release with the same
`BOLT_INSTALL` and a new tag. Run `bun run test:live` with the original
issue ID and login. Verify the Worker URL, database UUID, owner, issue
history and live edit. The test intentionally leaves DEMO-1 for later checks.

To rehearse a **code rollback** on an isolated installation with one
version receiving 100% of traffic, record both version IDs. Verify schema,
secrets and bindings are compatible with both. Use the previous Worker
version ID, which is distinct from the deployment ID.

```sh
bun run cf workers deployments create --worker "$WORKER_NAME" \
  --strategy percentage --versions '[{"version_id":"PREVIOUS_VERSION","percentage":100}]'
bun run test:live
bun run cf workers deployments create --worker "$WORKER_NAME" \
  --strategy percentage --versions '[{"version_id":"NEW_VERSION","percentage":100}]'
bun run test:live
```

Check the active traffic assignment and repeat anonymous and service checks
after each change. The [deployment API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/create/)
changes traffic. It leaves D1 data and migrations in place. An older version
can contain older application grants, so revoke temporary credentials at
Access as well. Never bypass a rollback compatibility failure.
