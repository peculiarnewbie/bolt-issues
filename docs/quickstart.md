# Get started

Issues is an open-source tracker for people and coding agents. Run it locally
to try a real workflow, or ask an agent to deploy a copy to your Cloudflare
account. Each installation owns its data.

## Run locally

Install [Git](https://git-scm.com/downloads), [Bun](https://bun.sh/)
and [Node.js](https://nodejs.org/en/download). Use Bun 1.4.5 and a
compatible Node.js release such as 24.22. Installing the [Issues project](https://github.com/peculiarnewbie/bolt-issues)
dependencies also installs the Cloudflare CLI (`cf`) locally. You can skip
the global CLI install. Local development uses its own database and
requires no Cloudflare login.

From a terminal, download the source and start the app. If you already have
the project open, run the last two commands from its root.

```sh
git clone https://github.com/peculiarnewbie/bolt-issues.git
cd bolt-issues
bun install --frozen-lockfile
bun run dev
```

Open [localhost:5173](http://localhost:5173) and select **Sign in**.
Enter an email address and display name, then select **Sign in locally**.
The first person to sign in is an administrator.

The dev command starts Vite on port 5173 and the local Worker on 8787.
Vite forwards API calls and live updates. Keep local sign-in on your own
machine. It accepts any email address.

## Create a team

Select **New team**. Choose a name and a short key for use in links,
searches and API calls. For example, a team with the key `WEB` gets issue
numbers like `WEB-1`.

## File an issue

Press `c` in the team list. Give the issue a concrete title such as
**Keep filters when returning to the list**. Describe the behavior,
then paste one acceptance criterion per line.

```text
The previous search text is still present.
The selected label is still applied.
The previously opened row is visible.
```

Select **Agent-ready** if an agent can pick this up. Choose **Create issue**.
On the issue page, check a criterion or add a comment. Open the team in a
second tab to see changes arrive through live sync.

## Put it to work

Use **Display** to try the board, calendar or timeline. Choose **Save view**
to keep a private combination of filters and layout. The workspace guide
covers keyboard shortcuts and dates.

For your own deployment, open **Deploy to Cloudflare**. You can paste the
prompt into an agent from an empty directory or run the pinned `cf` CLI
yourself.
If you already have a Worker and a sign-in system, start with the embedding
guide instead.
