# HTTP API

Use the same origin as the workspace. The API lives under `/api/v1`.
The installation's [OpenAPI document](/openapi.json) lists the operations,
schemas, permissions and agent annotations available in this build.

## Inspect the installation

From a signed-in local workspace, try this read-only example in the
browser console. Same-origin requests include your session cookie.

```js
const response = await fetch("/api/v1/teams?overview=true");
if (!response.ok) throw new Error((await response.json()).detail);
console.table(await response.json());
```

Outside the browser, send an [access token](sign-in.md#access-tokens) as
`Authorization: Bearer TOKEN`.

Use `GET /api/v1/meta` to check enabled modules and sign-in methods.
Read `GET /api/v1/me` to see your identity and permissions. When a
deployment is protected by Access, its policy also applies to the schema
and metadata.

## Read and search

| Request                                         | Result                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| `GET /api/v1/teams`                             | Team keys and names. Add `?overview=true` for counts.             |
| `GET /api/v1/issues?team=WEB&agentReady=true`   | Open issues marked ready for an agent.                            |
| `GET /api/v1/issues?search=filters&closed=true` | Matching titles across teams, including closed work.              |
| `GET /api/v1/issues/WEB-1`                      | One issue with criteria, links, sub-issues and recent history.    |
| `GET /api/v1/issues/WEB-1/history`              | Issue events, newest first.                                       |
| `GET /api/v1/issues/WEB-1/comments`             | The comment thread.                                               |
| `GET /api/v1/sync/teams/WEB`                    | Team snapshot, including workflow IDs and categories in `states`. |

Issue lists return 50 results by default. Use `limit` up to 200 and
increase `offset` to fetch the next page. Resolve assignee IDs with
`GET /api/v1/people`.

Issue detail and history return up to 50 events. When you see
`nextBefore`, pass it as `before` to the history endpoint for older events.

For large teams, add `snapshotAfter=0` to a sync request. This also works
with `since` when a large delta falls back to a snapshot. Follow each
`nextAfter` as `snapshotAfter`, omitting `since` on those requests. Apply
the combined snapshot only after the last page. If the version changed
during paging, pull again with `since` set to the first page's version.

## Create an issue

This example creates real work. Run it in the browser console of a local
installation where you can write to the `WEB` team. It prints the allocated
issue key and team version.

```js
const id = crypto.randomUUID();
const create = () =>
	fetch("/api/v1/issues", {
		method: "POST",
		headers: { "Content-Type": "application/json", "Mutation-Id": id },
		body: JSON.stringify({
			team: "WEB",
			title: "Keep filters when returning to the list",
			criteria: ["The selected label is still applied."],
			agentReady: true,
		}),
	});
console.log(await (await create()).json());
```

Use `PATCH /api/v1/issues/WEB-1` with only the fields to change. For
a state transition, look up the team's state ID first. For automation,
see the agent guide for claim, renewal and release.

## Retry safely

Generate one `Mutation-Id` per logical write. Reuse it only for the same
request through the same credential. For example, if the connection drops
after creating an issue, call `create()` again without regenerating `id`.
For 24 hours the same command can return its original result after a fresh
permission check. After that window, verify the result before retrying.

## Handle errors

Look at the HTTP status and the problem response's `detail` field.
A `401` calls for sign-in. A `403` means the identity lacks permission.
For `409`, check whether another agent holds the issue or whether you
reused a mutation ID with different input. Read the current issue before
deciding what to do next.
