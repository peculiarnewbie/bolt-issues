import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createIssues } from "@bolt-issues/core/issues";
import { issueMigrations, migrate } from "@bolt-issues/core/issues/d1";
import { testD1 } from "@bolt-issues/core/testing";

const author = { userId: "jane", credentialId: "laptop", via: "agent" };
async function setup() {
	const sqlite = new Database(":memory:");
	const db = testD1(sqlite);
	await migrate(db, issueMigrations);
	const pokes: [string, number][] = [];
	let now = Date.parse("2026-12-10T00:00:00Z");
	let allowed = true;
	const engine = createIssues({
		db,
		authorize: () => allowed,
		now: () => new Date(now),
		onWrite: (team, v) => {
			pokes.push([team, v]);
		},
	});
	const work = engine.forActor(author);
	await work.createTeam({ key: "WEB", name: "Web" });
	return {
		sqlite,
		db,
		work,
		pokes,
		use: (mutationId: string, credentialId = author.credentialId) =>
			engine.forActor({ ...author, credentialId }, { mutationId }),
		advance: (ms: number) => {
			now += ms;
		},
		revoke: () => {
			allowed = false;
		},
	};
}
const input = { team: "WEB", title: "Fix navigation", agentReady: true };

test("issue and lease commands write each changed row once", async () => {
	const { sqlite, use, work, advance } = await setup();
	// SQLite counts table rows, including receipts. D1 also counts index writes.
	const total = sqlite.query<{ n: number }, []>(
		"SELECT total_changes() AS n",
	);
	let last = total.get()!.n;
	function changes() {
		const before = last;
		last = total.get()!.n;
		return last - before;
	}
	const client = use("workflow");
	const { key } = await client.createIssue(input);
	expect(changes()).toBe(4); // team, issue, event, receipt
	const first = await client.claimIssue(key, { label: "Build" });
	expect(changes()).toBe(6); // also the lease and a state change event
	advance(60_000);
	const renew = () => use("renew").claimIssue(key, { label: "Review" });
	const renewed = await renew();
	expect(changes()).toBe(4); // team, issue, lease, receipt
	expect(renewed.expiresAt > first.expiresAt).toBe(true);
	expect(await renew()).toEqual(renewed);
	expect(changes()).toBe(0);
	advance(60_000);
	await client.addComment(key, "Ready");
	expect(changes()).toBe(6); // team, issue, lease, comment, event, receipt
	expect((await work.listComments(key))[0]?.label).toBe("Review");
	const review = (await work.listStates("WEB")).find(
		(s) => s.category === "review",
	)!;
	await client.releaseIssue(key, { stateId: review.id });
	expect(changes()).toBe(6); // team, issue, lease, two events, receipt
	await client.updateIssue(key, { title: "Revised" });
	expect(changes()).toBe(4);
});

test("concurrent retries reserve one number and persist the exact result across isolates", async () => {
	const { sqlite, db, use, work, pokes, revoke } = await setup();
	const client = use("create-1");
	const values = await Promise.all(
		Array.from({ length: 8 }, () => client.createIssue(input)),
	);
	for (const item of values) expect(item).toEqual(values[0]!);
	expect(pokes).toEqual([
		["WEB", 1],
		["WEB", 2],
	]);
	expect(sqlite.query("SELECT count(*) FROM issue_events").values()).toEqual([
		[1],
	]);
	expect((await work.createIssue(input)).key).toBe("WEB-2");
	const fresh = createIssues({
		db,
		now: () => new Date("2026-12-10T00:01:00Z"),
		authorize: () => true,
	});
	expect(
		await fresh
			.forActor(author, { mutationId: "create-1" })
			.createIssue({ title: input.title, team: "WEB", agentReady: true }),
	).toEqual(values[0]!);
	await expect(
		client.createIssue({ ...input, title: "Other" }),
	).rejects.toMatchObject({ status: 409 });
	expect((await use("create-1", "phone").createIssue(input)).key).toBe(
		"WEB-3",
	);
	revoke();
	await expect(client.createIssue(input)).rejects.toMatchObject({
		status: 403,
	});
});
test("a failed receipt insert rolls back the write and a retry can succeed", async () => {
	const { use, sqlite, pokes, advance } = await setup();
	const client = use("retry");
	sqlite.run(
		"CREATE TRIGGER fault BEFORE INSERT ON mutation_receipts BEGIN SELECT RAISE(ABORT, 'write failed'); END",
	);
	await expect(client.createIssue(input)).rejects.toThrow(/write failed/);
	expect(pokes).toEqual([["WEB", 1]]);
	for (const table of ["issues", "issue_events", "mutation_receipts"])
		expect(sqlite.query(`select count(*) from ${table}`).values()).toEqual([
			[0],
		]);
	sqlite.run("DROP TRIGGER fault");
	expect(await client.createIssue(input)).toMatchObject({
		key: "WEB-1",
		version: 2,
	});
	advance(86_400_001);
	expect((await client.createIssue(input)).key).toBe("WEB-2");
});
test("scoped retries cover generated IDs, deleted targets, original leases, null and personal views", async () => {
	const { use, work, advance } = await setup();
	const client = use("workflow");
	expect(await client.nextIssue("WEB")).toBeNull();
	const { key } = await client.createIssue(input);
	expect(await client.nextIssue("WEB")).toBeNull();
	const next = await use("next").nextIssue("WEB");
	expect(next?.title).toBe(input.title);
	advance(3000);
	expect(await use("next").nextIssue("WEB")).toEqual(next);
	const claim = await client.claimIssue(key);
	advance(3000);
	expect(await client.claimIssue(key)).toEqual(claim);
	for (const call of [
		() => client.createLabel("WEB", { name: "Bug", color: "#aabbcc" }),
		() => client.createState("WEB", { name: "QA", category: "review" }),
		() => client.addComment(key, "A"),
		() => client.addCriterion(key, "First"),
		() => client.updateIssue(key, { title: "Revised" }),
		() => client.releaseIssue(key),
		() => client.saveView("WEB", { sort: "recent" }),
		() => client.deleteIssue(key),
	]) {
		const first = await call();
		expect(await call()).toEqual(first);
	}
	expect(await work.listIssues()).toEqual([]);
	expect(await client.createIssue(input)).toMatchObject({ key });
});
test("related rows use their owning team's cursor without extending its lease", async () => {
	const { work, advance, pokes } = await setup();
	await work.createTeam({ key: "OPS", name: "Ops" });
	const parent = await work.createIssue(input);
	const lease = await work.claimIssue(parent.key);
	advance(2 * 60_000);
	const child = await work.createIssue({
		team: "OPS",
		title: "Child",
		parentKey: parent.key,
	});
	const parentDelta = await work.pullTeam("WEB", lease.version);
	expect(parentDelta.issues[0]).toMatchObject({
		version: lease.version + 1,
		subIssues: { total: 1, done: 0 },
		lease: { expiresAt: lease.expiresAt },
	});
	expect(pokes.slice(-2)).toEqual([
		["OPS", child.version],
		["WEB", lease.version + 1],
	]);
	const done = (await work.listStates("OPS")).find(
		(s) => s.category === "done",
	)!;
	await work.updateIssue(child.key, { stateId: done.id });
	const completed = await work.pullTeam("WEB", parentDelta.version);
	expect(completed.issues[0]?.subIssues.done).toBe(1);
	await work.deleteIssue(child.key);
	expect(
		(await work.pullTeam("WEB", completed.version)).issues[0]?.subIssues
			.total,
	).toBe(0);
});

test("moving a child changes only its own fields and lease", async () => {
	const { work, advance } = await setup();
	await work.createTeam({ key: "OPS", name: "Ops" });
	const local = await work.createIssue(input);
	const remote = await work.createIssue({ ...input, team: "OPS" });
	const child = await work.createIssue({ ...input, parentKey: local.key });
	for (const { key } of [local, remote, child]) await work.claimIssue(key);
	const before = await Promise.all(
		[local, remote, child].map((i) => work.getIssue(i.key)),
	);
	advance(60_000);
	const edit = await work.updateIssue(child.key, {
		title: "Reparented",
		parentKey: remote.key,
	});
	const after = await work.getIssue(child.key);
	expect(after.version).toBe(edit.version);
	expect(after.title).toBe("Reparented");
	expect(after.lease!.expiresAt > before[2]!.lease!.expiresAt).toBe(true);
	for (const original of before.slice(0, 2)) {
		const parent = await work.getIssue(original.key);
		expect(parent).toMatchObject({
			title: original.title,
			updatedAt: original.updatedAt,
			lease: original.lease,
			parent: null,
			version:
				original.team === "WEB" ? edit.version : original.version + 1,
		});
	}
	// A cross-team create bumps the parent's version without allocating there.
	await work.createIssue({ ...input, parentKey: remote.key });
	expect((await work.createIssue({ ...input, team: "OPS" })).key).toBe(
		"OPS-2",
	);
});

// Pause after the command's preflight reads and before its transaction.
function pauseNextBatch(db: D1Database) {
	const batch = db.batch.bind(db);
	const scanned = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	db.batch = (async (statements) => {
		db.batch = batch;
		scanned.resolve();
		await resume.promise;
		return batch(statements);
	}) as typeof db.batch;
	return { scanned: scanned.promise, resume: resume.resolve };
}

test("a stale claim rolls back its version, history and receipt", async () => {
	const { db, work, use, pokes, sqlite } = await setup();
	const { key } = await work.createIssue(input);
	const { scanned, resume } = pauseNextBatch(db);
	const stale = use("late").claimIssue(key, { label: "Late" });
	await scanned;
	const winner = await use("first", "phone")
		.claimIssue(key, { label: "First" })
		.finally(resume);
	await expect(stale).rejects.toMatchObject({ status: 409 });
	const detail = await work.getIssue(key);
	expect(detail.lease?.label).toBe("First");
	expect(detail.events.filter((e) => e.kind === "claimed")).toHaveLength(1);
	expect((await work.pullTeam("WEB")).version).toBe(winner.version);
	expect(pokes).toHaveLength(3);
	expect(
		sqlite.query("SELECT mutation_id FROM mutation_receipts").values(),
	).toEqual([["first"]]);
});

test("an expiry scan cannot remove a lease renewed before the batch commits", async () => {
	const { work, db, advance, pokes } = await setup();
	const { key } = await work.createIssue(input);
	await work.claimIssue(key);
	advance(31 * 60_000);
	// Simulate a delayed expiry job and a renewal started just before expiry.
	const { scanned, resume } = pauseNextBatch(db);
	const expiring = work.expireLeases();
	await scanned;
	const renewer = createIssues({
		db,
		authorize: () => true,
		now: () => new Date("2026-12-10T00:29:59Z"),
	}).forActor(author);
	const renewed = await renewer.claimIssue(key).finally(resume);
	expect(renewed.renewed).toBe(true);
	expect(await expiring).toEqual({ expired: 0 });
	const issue = await work.getIssue(key);
	expect(issue.lease?.expiresAt).toBe(renewed.expiresAt);
	expect(issue.events.some((e) => e.kind === "lease_expired")).toBe(false);
	expect((await work.pullTeam("WEB")).version).toBe(renewed.version);
	expect(pokes).toHaveLength(3);
});
test("failed expiry rolls back the lease deletion and the cursor", async () => {
	const { sqlite, work, advance } = await setup();
	const { key } = await work.createIssue(input);
	const lease = await work.claimIssue(key);
	advance(31 * 60_000);
	sqlite.run(
		"CREATE TRIGGER fault BEFORE INSERT ON issue_events BEGIN SELECT RAISE(ABORT, 'failed history'); END",
	);
	await expect(work.expireLeases()).rejects.toThrow(/failed history/);
	expect(sqlite.query("SELECT expires_at FROM leases").values()).toEqual([
		[lease.expiresAt],
	]);
	expect((await work.pullTeam("WEB")).version).toBe(lease.version);
	sqlite.run("DROP TRIGGER fault");
	expect(await work.expireLeases()).toEqual({ expired: 1 });
});

test("incoming links invalidate the target's team on add, unlink and source deletion", async () => {
	const { work, use } = await setup();
	await work.createTeam({ key: "OPS", name: "Ops" });
	const source = await work.createIssue(input);
	const target = await work.createIssue({ ...input, team: "OPS" });
	const link = () =>
		use("link").linkIssue(source.key, { target: target.key });
	expect(await link()).toEqual(await link());
	expect(
		(await work.pullTeam("OPS", target.version)).issues[0]?.version,
	).toBe(3);
	await work.unlinkIssue(source.key, target.key);
	expect((await work.pullTeam("OPS", 3)).issues[0]?.version).toBe(4);
	await work.linkIssue(source.key, { target: target.key });
	await work.deleteIssue(source.key);
	expect((await work.pullTeam("OPS", 5)).issues[0]?.version).toBe(6);
	expect((await work.getIssue(target.key)).incoming).toHaveLength(0);
});
