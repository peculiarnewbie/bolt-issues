# Connect an agent

An agent can take a short lease on an issue, check acceptance criteria and
hand the work back for review. Use the same API as the web app, or call
the engine directly from your Worker.

## Give it a token

Open **Access tokens** and make one for this agent, named after it. Pick
`issues.read` and `issues.write`, plus `repos.read` and `repos.write` if it
works with code, `media.write` if it [uploads files](media.md), and
`apps.read` and `apps.write` if it [makes apps](apps.md). The agent
sends it on every request:

```http
GET /api/v1/me
Authorization: Bearer TOKEN
```

Give each agent its own token. Leases, history and reviews tell tokens apart,
and the token's name is shown beside what it writes.

## Check permissions

Read `GET /api/v1/me` with the credential the agent will actually use.
A read-only agent can inspect issues and suggest a plan. A working agent
needs `issues.write` to claim an issue, update criteria or add comments.

Behind Cloudflare Access, a service token on its own is **read-only**. For a
writing agent, send an access token as well, as the
[deployment guide](deploy.md#agents-and-git-behind-access) describes.

## Pick up work

Ask a person to add checkable criteria, select **Agent-ready** and leave
the issue in Todo or Backlog. Use `nextIssue` to claim one item in a
single operation. The following examples are HTTP request bodies for
an authenticated client. Use a fresh `Mutation-Id` for each action.

```http
POST /api/v1/teams/WEB/next
Content-Type: application/json

{"label":"Build agent"}
```

If the response contains `{"issue":null}`, stop. Otherwise read
`issue.key` and `issue.expiresAt`. Todo comes before Backlog, followed by
priority and then age. The call already claimed the issue.

For a specific assignment, use `POST /api/v1/issues/WEB-1/claim` with
the same body instead. A `409` means you should check the issue and its
current holder before proceeding.

## Record progress

Read `GET /api/v1/issues/WEB-1`. Use the returned criterion IDs and
check each item only after verifying it. Replace `CRITERION_ID` with the
actual ID.

```http
PATCH /api/v1/criteria/CRITERION_ID
Content-Type: application/json

{"done":true}
```

Add a note with what changed, how you checked it and any remaining risk.

```http
POST /api/v1/issues/WEB-1/comments
Content-Type: application/json

{"body":"Verified that Back restores both the search text and the selected label."}
```

A lease lasts 30 minutes. Writes on that issue through the holding credential
renew it. For longer work, claim the same key again before expiry with a
new mutation ID. If the lease has expired, check the current holder first.

## Hand off for review

Read `GET /api/v1/sync/teams/WEB`. In its `states` array, find the entry whose category is
`review` and pass its ID when releasing the claim. This moves the issue
and ends the lease in the same write.

```http
POST /api/v1/issues/WEB-1/release
Content-Type: application/json

{"stateId":"REVIEW_STATE_ID"}
```

To give work back, leave a comment about the blocker and use an
`unstarted` state ID. Sending `{}` only releases the lease. After a lost
response, retry the same operation with the same body, credential and
mutation ID.
