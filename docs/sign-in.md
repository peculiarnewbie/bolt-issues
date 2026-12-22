# Sign-in

A deployment finds out who is calling through one of three adapters. Roles,
permissions and history work the same with each.

| Adapter | Use it when |
| --- | --- |
| Built-in | The default. People sign in with GitHub, Google or an email code. |
| Cloudflare Access | You want Cloudflare to stop every request before it reaches the app. It currently admits one owner and read-only agents. |
| Your application | People already have accounts in something you run. |

[One file](../apps/worker/src/sign-in.ts) picks the adapter. The
[deployment guide](deploy.md#2-choose-how-people-sign-in) sets up the first two.

## Use your application's accounts

Return `hostSignIn` from `apps/worker/src/sign-in.ts` in your deployment
checkout. This example asks an auth Worker over a service binding named
`ACME_AUTH`. Declare it in `cloudflare.config.ts` and `src/env.ts`.

```ts
import { hostSignIn } from "@bolt-issues/auth";
import { permissionTable } from "./grants";

const ROLES = { reader: "viewer", staff: "member", owner: "admin" } as const;

export function signIn(services: Services<Env>): SignInAdapter {
	const { env, db } = services;
	return hostSignIn(
		{ db, permissions: permissionTable(env) },
		{
			name: "ACME",
			issuer: "https://auth.example.com",
			roles: "host",
			async identify(request) {
				const account = await env.ACME_AUTH.verify({
					cookie: request.headers.get("cookie"),
					authorization: request.headers.get("authorization"),
				});
				if (!account) return null;
				return {
					subject: account.id,
					email: account.email,
					name: account.name,
					role: ROLES[account.role],
					credential: { kind: "session", id: account.sessionId },
				};
			},
			signInUrl: (returnTo) =>
				"https://auth.example.com/login?next=" +
				encodeURIComponent(returnTo),
			signOutUrl: "https://auth.example.com/logout",
		},
	);
}
```

`bun run dev` uses the same file. To keep local sign-in while developing,
return the built-in adapter when `env.LOCAL_SIGN_IN` is `"true"`.

### What your application is responsible for

- **Check the credential on every call.** Return `null` for one that is
  missing, expired or belongs to an account you turned off. The next request
  is then refused. `identify` runs on every request, so keep it fast.
- **Send a permanent `subject`.** With `issuer` it makes the person's id
  here. Changing either makes them a new person. Never use an email address.
- **Send only verified email addresses.** An account can't take over a person
  who already has its address. It is refused until the operator sorts it out.
- **Give each agent its own `token` credential**, even when it acts for a
  person. Leases, history and reviews tell credentials apart. `scopes` narrows
  what a token may do, and no token can manage people.
- **Check the address in `signInUrl`** before sending someone back to it.

### Who sets roles

With `roles: "host"`, every account needs a `role` and the one you send is
used on each request. Changing a role here is refused with a message naming
your application. With `roles: "local"`, `ownerEmail` is always an admin,
everyone else starts as a member and admins change roles here.

Either way, invites are off, because your application decides who gets in.
An admin can still turn a person off here.

### What changes in the app

The sign-in page shows **Continue with ACME**. Everything under `/api/auth`
belongs to the adapter, so the built-in sign-in can't be used alongside it.
Writes and live connections started by another site are refused, including
your own subdomains, whatever your cookie's `SameSite` setting.
