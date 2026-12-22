---
name: deploy-bolt-issues
description: Install, upgrade, verify or roll back this repository's Issues Worker in an operator's own Cloudflare account using the pinned cf CLI. Use for live installations and deployment rehearsals.
metadata:
    version: "1.2.0"
---

# Deploy Bolt Issues

Read [the operator guide](../../../docs/deploy.md) in the same checkout. Use
the requested revision and the repository's existing build commands. A
request to check login or perform a dry run ends before account changes.

## Prepare the local tools

Check Git, Bun and Node.js. Help the user set up missing prerequisites.
If needed, clone `https://github.com/peculiarnewbie/bolt-issues.git`.
Run `bun install --frozen-lockfile` at the project root and verify the
pinned CLI with `bun run cf --version`. A global `cf` is optional.
If the version check fails, check the dependency install and the Node.js
version before attempting login.

## Inspect and deploy

1. Run `bun run cf whoami`. If needed, run `bun run cf auth login` and let
   the user sign in. Check whether Issues is already deployed on Cloudflare
   using the operator’s `BOLT_INSTALL` file and the selected account’s
   Workers and D1 databases. Ask the user which Cloudflare account to use,
   what to name the Worker, which email should own the workspace, how people
   should sign in (built-in unless they say otherwise), and whether to use
   a custom domain. Ask only for missing
   or ambiguous details. Keep the existing settings on upgrades unless the
   user requests a change. Never infer the owner from the CLI login or use
   example names. Inspect the target Worker, D1, current deployment,
   hostname and, if used, Access applications. Describe planned changes and any
   new billable resources.
2. Reuse the operator's external `BOLT_INSTALL` file and keep an existing
   installation's sign-in unless asked to change it: people's ids depend on
   it. On a fresh install use the built-in sign-in with `ownerEmail` and at
   least one method from the guide. Have the user enter client secrets
   themselves, set `AUTH_SECRET` right after the first deployment and delete
   the secrets file. Only for Access, reconcile one hostname-specific
   application with the intended owner and optional named service identities
   and verify its audience and hostname. Do not widen a shared policy or
   substitute a service token for human owner verification.
3. Run the guide's checks and dry run. Compare every resource with the
   intended target. Use the Worker deployment scripts in the guide so the
   web assets and compiled server ship together on an authorized live run.
   After a timeout inspect state before retrying. Pin the discovered D1 ID
   in the external file and record the previous and current Worker versions.
4. Test anonymous denial and owner sign-in. Behind Access, also test
   read-only service permissions, and run the two-context browser check only
   with permission to write demo data.
   Repeat an upgrade against the pinned database and original issue ID. If a
   rollback rehearsal is requested, shift traffic to the compatible previous
   version, verify it, then restore and verify the new one. Stop on an
   unexpected traffic split or schema incompatibility.
5. Remove temporary grants and credentials. Leave the owner a URL, the
   local configuration path, tool selection, deployed version, rollback
   target, checks performed and outstanding actions. Never include API
   credentials, browser state, OTPs or login tokens in the report.
