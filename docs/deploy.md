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

Check whether I already have Issues deployed on Cloudflare. Ask me which Cloudflare account, Worker name and owner email to use, and whether I want a public domain. Ask only for missing or ambiguous details.

Preserve existing data on upgrades. Show me the dry run before deploying, then verify access and give me the URL.
```

The [deployment skill](../.agents/skills/deploy-bolt-issues/SKILL.md) walks
the agent through setup and verification. Keep login codes and tokens in
your browser or CLI. Follow the steps below if you prefer to deploy manually.

## Set up the CLI

Start with [Git](https://git-scm.com/downloads), [Bun](https://bun.sh/)
1.4.5 and [Node.js](https://nodejs.org/en/download). For Node.js, 24.22
or later in the 24.x series works. If you have the source already, open
the project root and skip the first two commands.

```sh
git clone https://github.com/peculiarnewbie/bolt-issues.git
cd bolt-issues
bun install --frozen-lockfile
bun run cf --version
```

If `cf` alone says “command not found”, use `bun run cf` from the project
root. It runs the local copy even if you have another version installed
globally. If the version check fails, verify `bun --version` and
`node --version`, then rerun `bun install --frozen-lockfile` and check
that it finishes successfully.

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
bun run cf zero-trust organization get
bun run cf zero-trust identity-providers list
bun run cf zero-trust access applications list
```

Confirm the account, its Workers subdomain, the owner address, identity
provider and intended permissions. Check all pages of results. A Worker
404 is expected on a fresh install. Resolve permission errors before
provisioning. The standalone deployment uses one Worker with static
assets, D1, a sync Durable Object and a scheduled handler. Usage and
Access seats belong to the selected account.

For an existing Worker, record its current hostname, D1 UUID, durable
namespace, selected tools, identity adapter and traffic assignment. Run
`bun run cf workers deployments list --worker "$WORKER_NAME"` and save
the current `deployments[0].versions` array outside the checkout. Preserve
intentional traffic splits. Check the database recovery point and review
generated migrations before upgrading.

## 2. Protect one hostname

Use the exact production hostname shown by Cloudflare. Create or reuse a
[self-hosted Access application](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
for that hostname. Worker-wide Access blocks the WebSocket upgrade needed
by the issue list. Preview URLs are disabled by this project. Keep other
routes off or separately protected.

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

Make a private file outside the checkout. Set `BOLT_INSTALL` to its absolute
path, for example `export BOLT_INSTALL="$HOME/.config/bolt-issues/install.json"`.
Populate it from the inspected account, organization and Access application.
These fields are identifiers. Keep all passwords, session cookies and
client secrets out of this file.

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

An existing install also needs its original top-level `databaseId` UUID.
The Worker verifies [signed application assertions](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
It binds a person to the issuer and subject and grants admin only to the
configured owner. Other people are denied in this initial adapter.
A directory invite alone cannot grant Access. An existing email attached
to another local ID requires deliberate identity migration. Keep cookie
installations on their original sign-in configuration until then.

### Optional public landing page

To publish the landing page, interactive demo and documentation, add the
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

### Optional read-only agents

Give each reader its own [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).
For a short-lived test on a new installation, restrict local file permissions
and capture the one-time response outside the checkout.

```sh
umask 077
token_file=$(mktemp)
bun run cf zero-trust access service-tokens create \\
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

## 3. Check and deploy

```sh
export BOLT_TOOLS=issues
bun check
bun test
bun scripts/migrations.ts --check
bun scripts/cloudflare-config.ts --check
bun run test:profiles --browser
bun run --cwd apps/worker deploy:dry-run
```

Set `CHROMIUM_PATH` if Chromium is outside PATH. The local tests use
disposable databases. The dry run should show DB, SYNC_ROOM, RELEASE
and ACCESS_POLICY. Inspect the name, exact account and pinned database
in the generated Cloudflare build output. The checked-in Wrangler file
always omits the private installation settings.

For an authorized deployment run the following with the same environment.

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

On the protected workspace hostname, confirm in a clean session that the home page, `/api/v1/me` and
`/openapi.json` all require Access. Sign in as the owner. Check
`/api/v1/meta` for `issues`, `access` and the deployed `versionId`. The
[version binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/)
reports the version actually serving the request.

The optional live test requires an authorized owner session and permission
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
bun run cf workers deployments create --worker "$WORKER_NAME" \\
  --strategy percentage --versions '[{"version_id":"PREVIOUS_VERSION","percentage":100}]'
bun run test:live
bun run cf workers deployments create --worker "$WORKER_NAME" \\
  --strategy percentage --versions '[{"version_id":"NEW_VERSION","percentage":100}]'
bun run test:live
```

Check the active traffic assignment and repeat anonymous and service checks
after each change. The [deployment API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/methods/create/)
changes traffic. It leaves D1 data and migrations in place. An older version
can contain older application grants, so revoke temporary credentials at
Access as well. Never bypass a rollback compatibility failure.
