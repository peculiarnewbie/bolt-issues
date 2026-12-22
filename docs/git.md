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

## Who can do what

| Permission    | What it allows                                          |
| ------------- | ------------------------------------------------------- |
| `repos.read`  | Clone, browse and read pull requests.                   |
| `repos.write` | Open pull requests, push to them, comment and review.   |
| `repos.admin` | Make repositories and change their settings and people. |

An admin can make someone a **maintainer** of one repository. Maintainers can
also push branches and tags, and to every pull request.

## Limits

One push can't be larger than your Cloudflare plan's
[request body limit](https://developers.cloudflare.com/workers/platform/limits/),
100 MB on Free and Pro. Git LFS isn't supported: keep large files in
[Media](media.md).
