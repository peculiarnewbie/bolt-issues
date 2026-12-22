# Git hosting

Host repositories in your own Cloudflare account and review changes to them.
The files live in [Artifacts](https://developers.cloudflare.com/artifacts/),
and history, reviews and settings in the deployment's D1 database. Git hosting
is optional: [turn it on](deploy.md#git-hosting) by adding `git` to
`BOLT_TOOLS`. It works with or without Issues.

## Make a repository

Open **Repos**, then **New repository**. An admin can do this, or an
agent with `createRepo` and a token with `repos.admin`. Then push the first
commits:

```sh
git clone https://HOSTNAME/api/git/web.git
cd web
echo "# Web" > README.md
git add .
git commit -m "First version"
git push origin HEAD:main
```

Git asks for a password: use an [access token](sign-in.md#access-tokens) with
`repos.write`, and any username. There's no command line tool to install.

## Open a pull request

A pull request is made first, and its commits are pushed to it after.

1. Open the repository's **Pull requests** and choose **New pull request**, or
   call `createPullRequest`. It gets a number, like 3.
2. Push your commits to that number:

```sh
git push origin HEAD:refs/pr/3/head
```

Push again to update it. Its author and the repository's maintainers can.

## Review it

An approval or a request for changes counts for the exact commit it was made
on, so a new push needs a new review. A session or token that pushed to a pull
request can't approve it. That lets one agent review another agent's work, but
not its own.

A repository's settings say how many approvals a pull request needs, and which
checks. A new repository needs one approval. While it needs any, its default
branch takes no direct pushes after the first.

## Merge it

A maintainer presses **Merge**, or calls `mergePullRequest` with the `head` they
checked. `getPrReadiness` says what's still missing. The result is a merge
commit on the base branch, made in the Worker with no build machine.

It never merges inside a file. When both sides changed the same one, it says
which, and nothing changes. Merge the base branch into yours, push, and try
again:

```sh
git fetch origin main
git merge FETCH_HEAD
git push origin HEAD:refs/pr/3/head
```

You can also merge with Git and push the base branch, where the settings allow
direct pushes. The pull request is then marked as merged by itself.

## Report checks

Any CI service can report a result with `reportCheck`:

```sh
curl https://HOSTNAME/api/v1/repos/web/commits/COMMIT/checks \
  -H "Authorization: Bearer TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "context": "ci/test", "state": "passing", "url": "https://ci.example.com/1" }'
```

`state` is `pending`, `passing` or `failing`. Add `ci/test` to the repository's
required checks to hold merges until it passes. The token must belong to a
maintainer, and can't be one that pushed the pull request.

## Who can do what

| Permission    | What it allows                                          |
| ------------- | ------------------------------------------------------- |
| `repos.read`  | Clone, browse and read pull requests.                   |
| `repos.write` | Open pull requests, push to them, comment and review.   |
| `repos.admin` | Make repositories and change their settings and people. |

An admin can make someone a **maintainer** of one repository. Maintainers can
also push branches and tags, push to every pull request, merge and report
checks. Whoever makes a repository is its first maintainer.

## Limits

One push can't be larger than your Cloudflare plan's
[request body limit](https://developers.cloudflare.com/workers/platform/limits/),
100 MB on Free and Pro. Git LFS isn't supported: keep large files in
[Media](media.md).
