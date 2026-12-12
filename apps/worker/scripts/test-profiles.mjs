// Build both profiles, then switch the actual Worker over the same local D1.
// The browser checks also use the built assets and the real sync room.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { coreMigrations, migrate } from "@bolt-issues/core";
import { createIssues } from "@bolt-issues/core/issues";
import { authMigrations } from "@bolt-issues/auth";
import baseline from "./operations.json" with { type: "json" };

const root = join(import.meta.dirname, "../../..");
const output = join(root, "apps/worker/.cloudflare/output/v1/workers/default");
const secret = crypto.randomUUID();

async function build(profile) {
	// Never use the operator’s live Access or database settings in local fixtures.
	const { BOLT_INSTALL: _ignored, ...env } = process.env;
	const result = Bun.spawnSync(["bun", "run", "build"], {
		cwd: root,
		env: { ...env, BOLT_TOOLS: profile },
		stdout: "inherit",
		stderr: "inherit",
	});
	assert.equal(result.exitCode, 0);
	const config = await Bun.file(join(output, "worker.config.json")).json();
	const enabled = profile === "issues";
	assert.equal(!!config.env.SYNC_ROOM, enabled);
	assert.equal(!!config.exports?.SyncRoom, enabled);
	assert.equal(!!config.triggers?.length, enabled);
	const contents = await Bun.file(join(output, "bundle/index.js")).text();
	if (!enabled)
		assert.doesNotMatch(
			contents,
			/CREATE TABLE .issues.|claimIssue|lease_expired/,
		);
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
			directory: join(output, "assets"),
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
		async function call(path, { method, body, id, status = 200 } = {}) {
			const response = await fetch(new URL(path, await runtime.ready), {
				method: method ?? (body ? "POST" : "GET"),
				headers: {
					cookie,
					...(id && { "Mutation-Id": id }),
					...(body && { "Content-Type": "application/json" }),
				},
				body: body ? JSON.stringify(body) : undefined,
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
	const { checkBrowser } = await import("./browser.mjs");
	await withWorker(config, async ({ runtime }) =>
		checkBrowser(await runtime.ready, profile),
	);
}

const empty = await build("none");
await browser(empty, "none");
await withWorker(empty, async ({ call, login, db }) => {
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
const full = await build("issues");
await browser(full, "issues");
await withWorker(full, async ({ call, login, db }) => {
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
await withWorker(full, async ({ restart, call, login, db }) => {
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
await withWorker({ ...full, env: missing }, async ({ login, call }) => {
	await login();
	await disabled(call);
	console.log(
		"Missing SYNC_ROOM disables Issues while shared services remain available.",
	);
});

for (const config of [full, empty]) {
	const { DB, ...env } = config.env;
	await withWorker(
		{ ...config, assets: undefined, env },
		async ({ call }) => {
			await call(meta, { status: 503 });
		},
	);
}
