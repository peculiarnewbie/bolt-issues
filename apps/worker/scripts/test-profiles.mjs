// The builds share one output folder, so they run in turn and each keeps a
// copy of its assets. The checks after that don't touch each other and run
// at the same time.
//
// Build each profile, then switch the actual Worker over the same local D1.
// The browser checks also use the built assets and the real sync room.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { coreMigrations, migrate } from "@bolt-issues/core";
import { createIssues } from "@bolt-issues/core/issues";
import { authMigrations } from "@bolt-issues/auth";
import { checkApps } from "./apps.mjs";
import { checkGit } from "./git.mjs";
import baseline from "./operations.json" with { type: "json" };

const root = join(import.meta.dirname, "../../..");
const output = join(root, "apps/worker/.cloudflare/output/v1/workers/default");
const secret = crypto.randomUUID();
const copies = await mkdtemp(join(tmpdir(), "worker-assets-"));
process.on("exit", () => rmSync(copies, { recursive: true, force: true }));

let web;
async function build(profile) {
	// Never use the operator’s live Access or database settings in local fixtures.
	const { BOLT_INSTALL: _ignored, ...env } = process.env;
	const run = (...command) => {
		const result = Bun.spawnSync(["bun", ...command], {
			cwd: root,
			env: { ...env, BOLT_TOOLS: profile },
			stdout: "inherit",
			stderr: "inherit",
		});
		assert.equal(result.exitCode, 0);
	};
	// The web app asks the Worker for its tools, so every selection gets the
	// same one, except none.
	const page = profile === "none" ? "none" : "app";
	if (web !== page) run("scripts/build-web.mjs");
	web = page;
	run("run", "--cwd", "apps/worker", "build");
	const config = await Bun.file(join(output, "worker.config.json")).json();
	const enabled = profile.includes("issues");
	const media = profile.includes("media");
	const apps = profile.includes("apps");
	for (const name of ["APPS", "APP_RUNNER", "LOADER"])
		assert.equal(!!config.env[name], apps);
	assert.equal(!!config.exports?.AppRunner, apps);
	assert.equal(config.assets.runWorkerFirst.includes("/_app/*"), apps);
	assert.equal(!!config.env.SYNC_ROOM, enabled);
	assert.equal(!!config.exports?.SyncRoom, enabled);
	assert.equal(!!config.triggers?.length, enabled);
	assert.equal(!!config.env.MEDIA, media);
	assert.equal(config.assets.runWorkerFirst.includes("/media/*"), media);
	const contents = await Bun.file(join(output, "bundle/index.js")).text();
	if (!enabled)
		assert.doesNotMatch(
			contents,
			/CREATE TABLE .issues.|claimIssue|lease_expired/,
		);
	assert.equal(/CREATE TABLE .media_files./.test(contents), media);
	assert.equal(/CREATE TABLE .app_sessions./.test(contents), apps);
	const assets = join(copies, profile);
	await cp(join(output, "assets"), assets, { recursive: true });
	return {
		name: config.name,
		compatibilityDate: config.compatibilityDate,
		manifest: {
			mainModule: "index.js",
			modules: { "index.js": { type: "esm", contents } },
		},
		env: {
			...config.env,
			DB: { type: "d1", id: "primary" },
			LOCAL_SIGN_IN: { type: "text", value: "true" },
			AUTH_SECRET: { type: "text", value: secret },
		},
		exports: config.exports,
		assets: {
			...config.assets,
			directory: assets,
			hasUserWorker: true,
		},
	};
}

async function withWorker(config, fn) {
	const dir = await mkdtemp(join(tmpdir(), "worker-profile-"));
	const start = (next) =>
		new Miniflare({
			cf: false,
			resourcePersistencePath: dir,
			workers: [{ config: next }],
		});
	let runtime = start(config);
	async function restart(next) {
		await runtime.dispose();
		runtime = start(next);
		await runtime.ready;
	}
	try {
		let cookie = "";
		async function call(
			path,
			{ method, body, raw, id, status = 200 } = {},
		) {
			const response = await fetch(new URL(path, await runtime.ready), {
				method: method ?? (body ? "POST" : "GET"),
				headers: {
					cookie,
					...(id && { "Mutation-Id": id }),
					...(body && { "Content-Type": "application/json" }),
				},
				body: raw ?? (body && JSON.stringify(body)),
			});
			const text = await response.text();
			assert.equal(
				response.status,
				status,
				path + " " + text.slice(0, 260),
			);
			if (response.headers.has("set-cookie"))
				cookie = response.headers.get("set-cookie").split(";")[0];
			if (status === 200) return JSON.parse(text);
		}
		const login = () =>
			call("/api/auth/local", {
				body: { email: "jane@example.com", name: "Jane" },
			});
		await fn({
			runtime,
			restart,
			call,
			login,
			base: () => runtime.ready,
			cookie: () => cookie,
			db: () => runtime.getD1Database("DB"),
		});
	} finally {
		await runtime.dispose();
		await rm(dir, { recursive: true, force: true });
	}
}

const meta = "/api/v1/meta",
	teams = "/api/v1/teams",
	issues = "/api/v1/issues";
async function disabled(call) {
	assert.deepEqual((await call(meta)).modules, []);
	assert.deepEqual((await call("/api/v1/me")).permissions, ["people.admin"]);
	await call(teams, { status: 404 });
	await call(issues, { body: { team: "WEB", title: "Hidden" }, status: 404 });
	await call("/api/v1/sync/teams/WEB/live", { status: 404 });
	const spec = await call("/openapi.json");
	const ids = Object.values(spec.paths).flatMap((methods) =>
		Object.values(methods).map((op) => op.operationId),
	);
	for (const id of baseline.issues) assert(!ids.includes(id), id);
	return ids;
}

async function browser(config, profile) {
	if (!process.argv.includes("--browser")) return;
	const { checkAppPages, checkBrowser, checkMedia, checkMerge } =
		await import("./browser.mjs");
	await withWorker(config, async ({ base, call, login }) => {
		if (profile.includes("apps")) {
			await login();
			return checkAppPages(await base(), call);
		}
		if (profile === "git") {
			await login();
			return checkMerge(await base(), call);
		}
		return profile.includes("media")
			? checkMedia(await base())
			: checkBrowser(await base(), profile);
	});
}

const empty = await build("none");
const withMedia = await build("issues,media");
const onlyGit = await build("git");
const onlyMedia = await build("media");
const withApps = await build("git,media,apps");
const full = await build("issues");
const checks = [
	browser(empty, "none"),
	browser(withMedia, "issues,media"),
	browser(onlyGit, "git"),
	browser(withApps, "git,media,apps"),
	browser(full, "issues"),
];
const check = (config, fn) => checks.push(withWorker(config, fn));

check(empty, async ({ call, login, db }) => {
	await login();
	const ids = await disabled(call);
	for (const id of baseline.shared) assert(ids.includes(id), id);
	const rows = await (
		await db()
	)
		.prepare(
			"SELECT name FROM sqlite_master WHERE name IN ('issues','teams','leases','issue_events')",
		)
		.all();
	assert.deepEqual(rows.results, []);
	console.log(
		"Empty installation has only shared operations and no issue tables.",
	);
});
check(withMedia, async ({ call, login, base, cookie }) => {
	await login();
	assert.deepEqual((await call(meta)).modules, ["issues", "media"]);
	const file = async (path, init = {}) => {
		const response = await fetch(new URL(path, await base()), {
			...init,
			headers: { cookie: cookie(), ...init.headers },
		});
		return response;
	};
	const small = await file("/media/web/a.txt", {
		method: "PUT",
		body: "0123456789",
	});
	assert.equal(small.status, 200, await small.clone().text());
	const middle = await file("/media/web/a.txt", {
		headers: { range: "bytes=2-4" },
	});
	assert.equal(middle.status, 206);
	assert.equal(await middle.text(), "234");
	const anonymous = { headers: { cookie: "" } };
	assert.equal((await file("/media/web/a.txt", anonymous)).status, 401);

	// Two real parts, the second one short, and a seek across the join.
	const size = 32 * 1024 * 1024 + 11;
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = (i * 31) >> 3;
	const upload = await call("/api/v1/media/uploads", {
		body: { path: "web/film.mp4", size },
		id: "film",
	});
	assert.equal(upload.parts, 2);
	const parts = await Promise.all(
		[1, 2].map(async (number) => {
			const from = (number - 1) * upload.partSize;
			const sent = await file(upload.partUrl + number, {
				method: "PUT",
				body: bytes.subarray(from, from + upload.partSize),
			});
			assert.equal(sent.status, 200, await sent.clone().text());
			return sent.json();
		}),
	);
	const finish = {
		body: { parts },
		id: "film-done",
	};
	const done = await call(
		`/api/v1/media/uploads/${upload.uploadId}/finish`,
		finish,
	);
	assert.deepEqual(
		await call(`/api/v1/media/uploads/${upload.uploadId}/finish`, finish),
		done,
	);
	const from = upload.partSize - 4;
	const seek = await file("/media/web/film.mp4", {
		headers: { range: `bytes=${from}-` },
	});
	assert.equal(seek.headers.get("content-type"), "video/mp4");
	assert.deepEqual(
		new Uint8Array(await seek.arrayBuffer()),
		bytes.slice(from),
	);
	await call("/api/v1/media/folders/web", {
		method: "PATCH",
		body: { public: true },
	});
	assert.equal((await file("/media/web/a.txt", anonymous)).status, 200);
	await call("/api/v1/media/files?path=web/film.mp4", { method: "DELETE" });
	assert.equal((await file("/media/web/film.mp4")).status, 404);
	assert.deepEqual((await call("/api/v1/media/folders")).folders, [
		{ name: "web", public: true, files: 1, bytes: 10 },
	]);
	console.log("Files upload whole and in parts, seek, open up and delete.");
});
{
	const { MEDIA, ...missing } = withMedia.env;
	check({ ...withMedia, env: missing }, async (worker) => {
		await worker.login();
		assert.deepEqual((await worker.call(meta)).modules, ["issues"]);
		await worker.call("/media/web/a.txt", { status: 404 });
		await worker.call("/api/v1/media/folders", { status: 404 });
		await worker.call(teams, { body: { key: "WEB", name: "Web" } });
		console.log("Missing MEDIA disables media and nothing else.");
	});
}
check(onlyGit, checkGit);
check(onlyMedia, async ({ call, login }) => {
	await login();
	assert.deepEqual((await call(meta)).modules, ["media"]);
	await call("/media/web/a.txt", { method: "PUT", raw: "alone" });
	assert.equal((await call("/api/v1/media/folders")).folders[0].files, 1);
	await call(teams, { status: 404 });
	await call("/api/v1/repos", { status: 404 });
	console.log("Media works on its own.");
});
check(withApps, checkApps);
{
	const { LOADER, ...missing } = withApps.env;
	check({ ...withApps, env: missing }, async (worker) => {
		await worker.login();
		assert.deepEqual((await worker.call(meta)).modules, ["git", "media"]);
		await worker.call("/api/v1/apps", { status: 404 });
		await worker.call("/_app/x/", { status: 404 });
		await worker.call("/api/v1/repos");
		console.log("Missing LOADER disables apps and nothing else.");
	});
}
check(full, async ({ call, login, db }) => {
	await login();
	await call(teams, { body: { key: "WEB", name: "Web" } });
	const create = {
		body: { team: "WEB", title: "One request" },
		id: "retry-1",
	};
	const [first, retry] = await Promise.all([
		call(issues, create),
		call(issues, create),
	]);
	assert.deepEqual(first, retry);
	assert.equal(first.version, 2);
	assert.equal(first.key, "WEB-1");
	await call(issues, {
		...create,
		body: { ...create.body, title: "Changed" },
		status: 409,
	});
	const detail = await call(issues + "/WEB-1");
	assert.equal(detail.events.length, 1);
	assert.equal(detail.id, first.id);
	const snapshot = await call("/api/v1/sync/teams/WEB");
	assert.equal(snapshot.issues.length, 1);
	assert.equal(snapshot.version, 2);
	const database = await db();
	assert.equal(
		(
			await database
				.prepare("SELECT count(*) AS n FROM mutation_receipts")
				.first()
		).n,
		1,
	);
	console.log(
		"Concurrent HTTP creates committed one issue, event, receipt and version bump.",
	);
});

// Seed just the original combined migration and its real auth ledger. Leave
// the new tables absent until the new Worker handles its first request.
check(full, async ({ restart, call, login, db }) => {
	const database = await db();
	await migrate(database, [coreMigrations[0], ...authMigrations]);
	const author = { userId: "jane", credentialId: "session", via: "web" };
	const legacy = createIssues({
		db: database,
		authorize: () => true,
	}).forActor(author);
	await legacy.createTeam({ name: "Web", key: "WEB" });
	const original = await legacy.createIssue({
		team: "WEB",
		title: "Original",
		body: "Keep this text",
	});
	await legacy.addComment(original.key, "Keep this comment");
	const before = await legacy.getIssue(original.key);
	const ledger = (
		await database.prepare("SELECT * FROM _migrations ORDER BY id").all()
	).results;
	await login();
	const path = issues + "/" + original.key;
	assert.deepEqual(await call(path), before);
	const edited = await call(path, {
		method: "PATCH",
		body: { title: "After upgrade" },
		id: "edit",
	});
	const after = await call(path);
	assert.equal(after.id, before.id);
	assert.equal(after.events.length, before.events.length + 1);
	await restart({ ...empty, assets: undefined });
	await disabled(call);
	await restart(full);
	assert.deepEqual((await call(meta)).modules, ["issues"]);
	assert.deepEqual(await call(path), after);
	assert.deepEqual(
		await call(path, {
			method: "PATCH",
			body: { title: "After upgrade" },
			id: "edit",
		}),
		edited,
	);
	assert.deepEqual(await call(path), after);
	assert.equal((await call(path + "/comments"))[0].body, "Keep this comment");
	const merged = (
		await (
			await db()
		)
			.prepare("SELECT * FROM _migrations ORDER BY id")
			.all()
	).results;
	for (const entry of ledger)
		assert.deepEqual(
			merged.find((e) => e.id === entry.id),
			entry,
		);
	console.log(
		"Original IDs, history, comments, sessions, receipts and ledger survived upgrade and re-enabling.",
	);
});

const { SYNC_ROOM, ...missing } = full.env;
check({ ...full, env: missing }, async ({ login, call }) => {
	await login();
	await disabled(call);
	console.log(
		"Missing SYNC_ROOM disables Issues while shared services remain available.",
	);
});

for (const config of [full, empty]) {
	const { DB, ...env } = config.env;
	check({ ...config, assets: undefined, env }, async ({ call }) => {
		await call(meta, { status: 503 });
	});
}

const failed = (await Promise.allSettled(checks)).filter(
	(result) => result.status === "rejected",
);
for (const { reason } of failed) console.error(reason);
if (failed.length) process.exit(1);
