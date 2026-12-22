# Apps

An app is a repository that runs. Push to it and it's live, for everyone who
can sign in here. Nothing is built or deployed on the way: what's in the
commit is what's served. Apps are optional: [turn them on](deploy.md#apps) by
adding `git` and `apps` to `BOLT_TOOLS`.

## Make one

Open **Apps**, then **New app**, and give it a title. The page then shows the
commands to run, with your address filled in:

```sh
git clone https://HOSTNAME/api/git/team-lunch.git
cd team-lunch
mkdir public
echo '<h1>Hello</h1>' > public/index.html
git add .
git commit -m "First version"
git push origin HEAD:main
```

There's no command line tool to install. Git asks for a password: use an
[access token](sign-in.md#access-tokens) with `repos.write`, and any username.
An agent does the same with `createApp`, `git push` and `openApp`, using a
token with `apps.read`, `apps.write`, `repos.read` and `repos.write`.

## What's in the repository

| Path              | What it is                                      |
| ----------------- | ----------------------------------------------- |
| `public/`         | What browsers load, starting with `index.html`. |
| `server/index.js` | The server, if the app needs one.               |
| `app.json`        | Optional. Names other places for the two above. |

Anything else stays in the repository and is never served.

Load your files with relative addresses, `./main.js` and not `/main.js`: an
app doesn't live at the root of the site. In Vite, set `base: "./"`. For
routes inside a page, use the hash (`#/settings`).

Packages can come straight from [esm.sh](https://esm.sh), with no build. If
you do have a build, commit what it makes and say where it is:

```json
{ "public": "dist", "server": "dist-server/index.js" }
```

When something is wrong, the app's page says what and how to fix it instead of
opening. A push is never refused for it.

## Add a server

Export a class called `App` from `server/index.js`. It's a
[Durable Object](https://developers.cloudflare.com/durable-objects/) with its
own SQLite database, and it gets every request that isn't a file in `public/`:

```js
import { DurableObject } from "cloudflare:workers";

export class App extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		ctx.storage.sql.exec(
			"CREATE TABLE IF NOT EXISTS votes (dish TEXT, by TEXT)",
		);
	}

	async fetch(request) {
		const { sql } = this.ctx.storage;
		if (request.method === "POST") {
			const { dish } = await request.json();
			const by = decodeURIComponent(request.headers.get("x-user-name"));
			sql.exec("INSERT INTO votes VALUES (?, ?)", dish, by);
		}
		return Response.json(sql.exec("SELECT * FROM votes").toArray());
	}
}
```

The page calls it with plain `fetch("./votes")`. WebSockets work too:
`new WebSocket(new URL("./live", document.baseURI))` reaches the same `fetch`,
and `this.ctx.acceptWebSocket()` lets the app sleep between messages.

| In the server                                             | What it gives                                                                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `this.ctx.storage.sql`                                    | The app's database.                                                                                                             |
| `this.env.FILES`                                          | The app's own files: `get(name)`, `put(name, body, { type })`, `delete(name)`, `list({ prefix })`. Up to 32 MiB each.           |
| `x-user-id`, `x-user-name`, `x-user-email`, `x-user-role` | Who's calling. They're always set and a page can't fake them. The name is percent-encoded, as headers can't carry every letter. |
| `x-app-data`                                              | `live`, or the commit when it's a version someone is trying.                                                                    |

It can import other files in its folder: `.js`, `.mjs`, `.json`, `.wasm`, and
`.txt`, `.html` and `.sql` as text. There's no `node_modules`, so bundle what
it needs.

A page without a server can still ask who's looking, with `fetch("./__me")`.

## Versions

Every commit is a version. Open **Versions** to try any of them, from any
branch, with data of its own that starts empty. Nothing you do there touches
the live app. That data is deleted when nobody has opened the version for 30
days.

Live follows `main`. The next person to open the app after a push gets the new
version, and the server moves with it on the same database, so keep changes to
your tables compatible. To roll back, press **Make live** on an older version.
Pushes then don't go live until you press **Follow the latest again**. A tab
that already has the app open keeps its page until the app is opened again.

If you set the repository to require approvals or checks, `main` stops taking
direct pushes. A new app's repository requires neither.

## Logs

What the server prints with `console.log`, and every error it throws, is under
**Versions** or at `GET /api/v1/apps/team-lunch/logs`. The last 500 lines are
kept, for each version apart.

## Use Media

With [Media](media.md) on, a page can show any file its reader may see, private
folders included, at `./__media/` followed by its path:

```html
<img src="./__media/web/hero.png" alt="" />
```

## What keeps apps apart

An app can be written by anyone who can push, or by an agent, so it isn't
trusted with anything but itself.

- **The page** runs in a sandboxed frame with no origin. It can't read this
  site's cookies, storage or API, and it can load and call only its own
  address and esm.sh.
- **The server** runs in an isolate of its own, with no network and nothing in
  `env` but its files. It can't reach the deployment's database or another app.
- **The address** an app opens at carries a secret made for one person, and
  works for 12 hours, or an hour when a token asked for it. New requests stop
  within 30 seconds of that person losing their account. Don't share it: whoever has it
  is you, inside that app.

An app does learn the name, email and role of everyone who opens it.

## What it can't do

- Call other services. The server has no network.
- Run on a schedule. Alarms aren't available.
- Act on issues or repositories for the person using it.
- Serve one file over 32 MiB, or more than 2,000 files. Put those in Media.
- Use a server over 4 MiB, or more than 30 seconds of CPU time in one request.

## Requests

| Request                                | Result                                                                |
| -------------------------------------- | --------------------------------------------------------------------- |
| `GET /api/v1/apps`                     | Every app.                                                            |
| `POST /api/v1/apps`                    | Makes one, with its repository. `existingRepo` uses one that's there. |
| `GET /api/v1/apps/team-lunch`          | What's live, and any problems.                                        |
| `PATCH /api/v1/apps/team-lunch`        | Renames it, or holds a commit live with `pinnedCommit`.               |
| `DELETE /api/v1/apps/team-lunch`       | Deletes the app and its data. The repository stays.                   |
| `GET /api/v1/apps/team-lunch/versions` | Its commits. `from` takes a branch or commit.                         |
| `POST /api/v1/apps/team-lunch/open`    | An address to use it at. `version` opens another commit.              |
| `GET /api/v1/apps/team-lunch/logs`     | What its server printed and threw.                                    |
