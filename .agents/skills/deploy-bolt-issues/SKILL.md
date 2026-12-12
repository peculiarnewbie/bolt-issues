---
name: deploy-bolt-issues
description: Install, upgrade, verify or roll back this repository's Issues Worker in an operator's own Cloudflare account using the pinned cf CLI. Use for live installations and deployment rehearsals.
metadata:
  version: "1.1.0"
---

# Deploy Bolt Issues

Read [the operator guide](../../../docs/deploy.md) in the same checkout. Use
the requested revision and the repository's existing build commands. A
request to check login or perform a dry run ends before account changes.
If no checkout is available, clone
`https://github.com/peculiarnewbie/bolt-issues.git`. At the repository root
run `bun install --frozen-lockfile`. Use `bun run cf` for the project's
pinned Cloudflare CLI, including `bun run cf whoami` and, when needed,
`bun run cf auth login`. Use the Worker deployment scripts in the guide
so the web assets and ahead-of-time server build ship together.

1. Check for an existing installation and inspect the pinned CLI's
   `whoami` result. Ask the user which Cloudflare account to use, what
   to name the Worker, which email should own the workspace, and whether
   to publish the landing page on a custom domain. Ask only for missing
   or ambiguous details. Keep the existing settings on upgrades unless the
   user requests a change. Never infer the owner from the CLI login or use
   example names. Have the user complete any sign-in in the CLI or browser.
   Inspect the target Worker, D1, current deployment, hostname and Access
   applications. Describe planned changes and any new billable resources.
2. Reuse the operator's external `BOLT_INSTALL` file. On a fresh install
   reconcile one hostname-specific Access application with the intended
   owner and optional named service identities. Verify the audience and
   hostname. Do not widen a shared policy, enable a public admin endpoint
   or substitute a service token for human owner verification. Preserve an
   existing host's identity adapter unless asked to change it.
3. Run the guide's checks and dry run. Compare every resource with the
   intended target. Run the deployment script for an authorized live run.
   After a timeout inspect state before retrying. Pin the discovered D1 ID
   in the external file and record the previous and current Worker versions.
4. Test anonymous denial, owner sign-in and read-only service permissions.
   Run the two-context browser check only with permission to write demo data.
   Repeat an upgrade against the pinned database and original issue ID. If a
   rollback rehearsal is requested, shift traffic to the compatible previous
   version, verify it, then restore and verify the new one. Stop on an
   unexpected traffic split or schema incompatibility.
5. Remove temporary grants and credentials. Leave the owner a URL, the
   local configuration path, tool selection, deployed version, rollback
   target, checks performed and outstanding actions. Never include API
   credentials, browser state, OTPs or login tokens in the report.
