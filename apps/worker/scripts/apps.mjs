// An app from an empty repository to a deleted one, against the built
// Worker: real Git pushes, the real loader, facets and sockets.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const SERVER = `import { DurableObject } from "cloudflare:workers";
import { greeting } from "./greeting.js";
import settings from "./settings.json";

export class App extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS votes (dish TEXT, by TEXT)");
	}

	async fetch(request) {
		const url = new URL(request.url);
		const { sql } = this.ctx.storage;
		if (url.pathname === "/live") {
			const [client, server] = Object.values(new WebSocketPair());
			this.ctx.acceptWebSocket(server);
			return new Response(null, { status: 101, webSocket: client });
		}
		if (url.pathname === "/votes") {
			if (request.method === "POST") {
				const { dish } = await request.json();
				sql.exec("INSERT INTO votes VALUES (?, ?)", dish, request.headers.get("x-user-name"));
				console.log("vote for", dish);
				for (const socket of this.ctx.getWebSockets()) socket.send(dish);
			}
			return Response.json({
				greeting, max: settings.max, data: request.headers.get("x-app-data"),
				votes: sql.exec("SELECT dish, by FROM votes").toArray(),
			}, { headers: { "set-cookie": "stolen=1" } });
		}
		if (url.pathname.startsWith("/photos/")) {
			const name = url.pathname.slice(8);
			if (request.method === "PUT")
				return Response.json(await this.env.FILES.put(name, request.body, { type: "image/png" }));
			return (await this.env.FILES.get(name)) ?? new Response("none", { status: 404 });
		}
		if (url.pathname === "/photos") return Response.json(await this.env.FILES.list());
		if (url.pathname === "/headers") return Response.json(Object.fromEntries(request.headers));
		if (url.pathname === "/out") return fetch("https://example.com");
		if (url.pathname === "/away") return Response.redirect("https://example.com/");
		if (url.pathname === "/home") return new Response(null, { status: 302, headers: { location: "/votes?from=home" } });
		return new Response("Nothing here", { status: 404 });
	}
}
`;
export const PAGE = `<!doctype html>
<title>Team lunch</title>
<link rel="stylesheet" href="./main.css">
<h1>Lunch</h1>
<p id="who"></p>
<ul id="votes"></ul>
<button id="vote">Vote for soup</button>
<img id="hero" src="./__media/web/dot.svg" alt="" width="10">
<script type="module" src="./main.js"></script>
`;
export const SCRIPT = `const list = document.querySelector("#votes");
const show = ({ votes }) => list.replaceChildren(...votes.map(({ dish, by }) =>
	Object.assign(document.createElement("li"), { textContent: decodeURIComponent(by) + ": " + dish })));
const load = async () => show(await (await fetch("./votes")).json());
document.querySelector("#who").textContent = "Hello " + (await (await fetch("./__me")).json()).name;
document.querySelector("#vote").onclick = () => fetch("./votes", {
	method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dish: "soup" }),
});
const socket = new WebSocket(new URL("./live", document.baseURI));
socket.onmessage = load;
await load();
`;
export const FILES = {
	"public/index.html": PAGE,
	"public/main.js": SCRIPT,
	"public/main.css": "h1 { color: rgb(1, 2, 3); }",
	"public/help/index.html": "<h1>Help</h1>",
	"server/index.js": SERVER,
	"server/greeting.js": 'export const greeting = "one";\n',
	"server/settings.json": '{"max": 3}',
	"README.md": "Not served.",
};

/** A clone that commits whole files and pushes with an access token. */
export async function checkout(cloneUrl, token) {
	const dir = await mkdtemp(join(tmpdir(), "app-repo-"));
	const remote = new URL(cloneUrl);
	remote.username = "git";
	remote.password = token;
	const git = async (...args) => {
		// Neither the operator's settings nor their prompts.
		const run = Bun.spawn(["git", ...args], {
			cwd: dir,
			env: {
				PATH: process.env.PATH,
				HOME: dir,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_TERMINAL_PROMPT: "0",
			},
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, error, code] = await Promise.all([
			new Response(run.stdout).text(),
			new Response(run.stderr).text(),
			run.exited,
		]);
		assert.equal(code, 0, `git ${args[0]}: ${error}`);
		return out.trim();
	};
	// Nothing is in it yet, as when someone follows the app's page.
	await git("clone", "-q", remote.href, ".");
	await git("config", "user.name", "Jane");
	await git("config", "user.email", "jane@example.com");
	return {
		dir,
		git,
		async push(files, message, branch = "main") {
			for (const [path, text] of Object.entries(files)) {
				const to = join(dir, path);
				await mkdir(dirname(to), { recursive: true });
				await writeFile(to, text);
			}
			await git("add", "-A");
			await git("commit", "-q", "-m", message);
			await git("push", "-q", "origin", `HEAD:refs/heads/${branch}`);
			return git("rev-parse", "HEAD");
		},
		close: () => rm(dir, { recursive: true, force: true }),
	};
}

export const tokenFor = async (call, scopes) =>
	(await call("/api/v1/me/tokens", { body: { name: "Git", scopes } })).token;

const api = "/api/v1/apps";
const lunch = api + "/team-lunch";

export async function checkApps({ call, login, base, cookie }) {
	await login();
	assert.deepEqual((await call("/api/v1/meta")).modules, [
		"git",
		"media",
		"apps",
	]);
	const made = await call(api, {
		body: { name: "team-lunch" },
		id: "make",
	});
	assert.equal(made.title, "Team lunch");
	const open = (version) =>
		call(lunch + "/open", { body: version ? { version } : {} });
	assert.match((await open()).problems[0], /Nothing is pushed yet/);

	const token = await tokenFor(call, ["repos.read", "repos.write"]);
	const repo = await checkout(made.cloneUrl, token);
	try {
		const first = await repo.push(FILES, "First version");
		const got = await call(lunch);
		assert.equal(got.live.hash, first);
		assert.deepEqual(got.problems, []);
		const live = await open();
		assert.equal(live.commit, first);

		// What a browser gets, with no cookie.
		const at = (path, init, from = live) =>
			fetch(new URL(path, from.url), { redirect: "manual", ...init });
		const page = await at("./");
		assert.equal(await page.text(), PAGE);
		assert.equal(
			page.headers.get("content-type"),
			"text/html; charset=utf-8",
		);
		assert.match(
			page.headers.get("content-security-policy"),
			/^sandbox allow-scripts(?!.*allow-same-origin)/,
		);
		const script = await at("main.js", { headers: { range: "bytes=6-9" } });
		assert.equal(script.status, 206);
		assert.equal(await script.text(), SCRIPT.slice(6, 10));
		assert.equal(
			(await at("help")).headers.get("location"),
			new URL("help/", live.url).pathname,
		);
		assert.equal(await (await at("help/")).text(), "<h1>Help</h1>");
		for (const hidden of ["README.md", "server/index.js", "app.json"])
			assert.equal((await at(hidden)).status, 404, hidden);
		assert.equal(
			(await (await at("__me")).json()).email,
			"jane@example.com",
		);
		const media = await fetch(new URL("/media/web/dot.svg", await base()), {
			method: "PUT",
			headers: { cookie: cookie() },
			body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
		});
		assert.equal(media.status, 200);
		assert.equal((await at("__media/web/dot.svg")).status, 200);
		assert.equal((await at("__media/web/none.svg")).status, 404);

		// Its server.
		const vote = (dish, from) =>
			at(
				"votes",
				{ method: "POST", body: JSON.stringify({ dish }) },
				from,
			);
		const socket = new WebSocket(
			new URL("live", live.url).href.replace("http", "ws"),
		);
		await new Promise((resolve, reject) => {
			socket.onopen = resolve;
			socket.onerror = () => reject(new Error("The socket didn't open."));
		});
		const heard = new Promise((resolve) => {
			socket.onmessage = ({ data }) => resolve(data);
		});
		const voted = await vote("soup");
		assert.equal(voted.headers.get("set-cookie"), null);
		assert.equal(voted.headers.get("access-control-allow-origin"), "*");
		assert.deepEqual(await voted.json(), {
			greeting: "one",
			max: 3,
			data: "live",
			votes: [{ dish: "soup", by: "Jane" }],
		});
		assert.equal(await heard, "soup");
		const sent = await (
			await at("headers", {
				headers: {
					cookie: "a=b",
					"x-user-id": "someone",
					"x-app-data": "other",
					"x-mine": "kept",
				},
			})
		).json();
		assert.equal(sent.cookie, undefined);
		assert.equal(sent["x-app-data"], "live");
		assert.equal(sent["x-user-email"], "jane@example.com");
		assert.notEqual(sent["x-user-id"], "someone");
		assert.equal(sent["x-mine"], "kept");
		assert.equal((await at("out")).status, 500);
		assert.equal((await at("away")).status, 502);
		assert.equal(
			(await at("home")).headers.get("location"),
			new URL("votes?from=home", live.url).pathname + "?from=home",
		);
		await at("photos/a.png", { method: "PUT", body: "bytes" });
		const photo = await at("photos/a.png");
		assert.equal(photo.headers.get("content-type"), "image/png");
		assert.equal(await photo.text(), "bytes");
		assert.equal(
			(await (await at("photos")).json()).files[0].name,
			"a.png",
		);
		const preflight = await at("votes", {
			method: "OPTIONS",
			headers: {
				"access-control-request-method": "POST",
				"access-control-request-headers": "content-type",
			},
		});
		assert.equal(preflight.status, 204);

		// Another version, on data of its own.
		const second = await repo.push(
			{ "server/greeting.js": 'export const greeting = "two";\n' },
			"Greet twice",
			"next",
		);
		const preview = await open("next");
		assert.equal(preview.commit, second);
		assert.deepEqual(await (await vote("cake", preview)).json(), {
			greeting: "two",
			max: 3,
			data: second,
			votes: [{ dish: "cake", by: "Jane" }],
		});
		assert.equal((await at("photos/a.png", {}, preview)).status, 404);

		// Live moves with main and keeps its data, open tabs included.
		await repo.push({ "README.md": "Again" }, "Notes");
		assert.equal((await (await at("votes")).json()).greeting, "one");
		const moved = await open();
		assert.notEqual(moved.commit, first);
		for (const tab of [moved, live])
			assert.deepEqual(await (await at("votes", {}, tab)).json(), {
				greeting: "two",
				max: 3,
				data: "live",
				votes: [{ dish: "soup", by: "Jane" }],
			});

		// A broken push says what's wrong, and pinning goes back.
		const broken = await repo.push(
			{ "public/index.html": '<script src="/main.js"></script>' },
			"Break it",
		);
		const refused = await open();
		assert.equal(refused.url, null);
		assert.match(refused.problems[0], /\.\/main\.js/);
		await call(lunch, {
			method: "PATCH",
			body: { pinnedCommit: broken },
			status: 409,
		});
		await call(lunch, { method: "PATCH", body: { pinnedCommit: first } });
		const back = await open();
		assert.equal(back.commit, first);
		assert.equal(
			(await (await at("votes", {}, back)).json()).greeting,
			"one",
		);
		const { versions } = await call(lunch + "/versions");
		assert.equal(versions.length, 4);
		assert.deepEqual(
			versions.filter((entry) => entry.live).map((entry) => entry.hash),
			[first],
		);

		// A server that can't start says so, and starts once it's fixed.
		await repo.push(
			{
				"public/index.html": PAGE,
				"server/index.js": "export class App {",
			},
			"Typo",
			"typo",
		);
		const typo = await open("typo");
		const failed = await at("votes", {}, typo);
		assert.equal(failed.status, 500, await failed.clone().text());
		await repo.push({ "server/index.js": SERVER }, "Fixed", "typo");
		assert.equal((await at("votes", {}, await open("typo"))).status, 200);

		const wait = async (path, message) => {
			for (let tries = 0; ; tries++) {
				const { lines } = await call(path);
				if (lines.some((line) => line.message.includes(message)))
					return lines;
				assert(
					tries < 50,
					`"${message}" isn't in ${JSON.stringify(lines)}`,
				);
				await Bun.sleep(100);
			}
		};
		const lines = await wait(
			lunch + "/logs",
			"not permitted to access the internet",
		);
		assert(lines.some(({ message }) => message === "vote for soup"));
		assert(!lines.some(({ message }) => message.includes("cake")));
		await wait(
			lunch + "/logs?version=" + typo.commit,
			"didn't answer GET /votes",
		);

		// Gone, with what it saved.
		socket.close();
		await call(lunch, { method: "DELETE" });
		await call(lunch, { status: 404 });
		assert.notEqual((await at("votes")).status, 200);
		await call(api, {
			body: { name: "team-lunch", existingRepo: true },
			id: "again",
		});
		await call(lunch, { method: "PATCH", body: { pinnedCommit: first } });
		const fresh = await (await at("votes", {}, await open())).json();
		assert.deepEqual(fresh.votes, []);
	} finally {
		await repo.close();
	}
	console.log(
		"An app is pushed, opened, previewed, rolled back, logged and deleted.",
	);
}
