import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
	createIssues,
	LeaseHeld,
	type Author,
	type IssuePermission,
} from "@bolt-issues/core/issues";
import { issueMigrations, migrate } from "@bolt-issues/core/issues/d1";
import { testD1 } from "@bolt-issues/core/testing";
import { coreMigrations } from "../src";

const jane = { userId: "jane", credentialId: "session-1", via: "web" };
const agent = {
	userId: "jane",
	credentialId: "grant-1",
	via: "agent",
	label: "Laptop",
};
const other = { userId: "eli", credentialId: "grant-2", via: "agent" };
const now = () => new Date("2026-01-01T12:00:00Z");

async function setup() {
	const sqlite = new Database(":memory:");
	const db = testD1(sqlite);
	await migrate(db, issueMigrations);
	const pokes: number[] = [];
	const engine = createIssues({
		db,
		now,
		authorize: (actor, permission) =>
			permission !== "teams.admin" ||
			actor.credentialId === jane.credentialId,
		onWrite: (_, version) => {
			pokes.push(version);
		},
	});
	const work = engine.forActor(jane);
	await work.createTeam({ key: "WEB", name: "Web" });
	await work.createIssue({ team: "WEB", title: "Ship it", agentReady: true });
	return { sqlite, db, engine, work, pokes };
}

test("a host installs its own migrations and just Issues on one binding", async () => {
	const sqlite = new Database(":memory:");
	const db = testD1(sqlite);
	const host = [
		{
			id: "host/1",
			statements: ["CREATE TABLE users (handle TEXT PRIMARY KEY)"],
		},
	];
	await migrate(db, host);
	await migrate(db, issueMigrations);
	await migrate(db, [...host, ...issueMigrations]);
	const schema = (db: Database) =>
		db
			.query(
				"SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND tbl_name NOT IN ('_migrations', 'users', 'events', 'event_cursors', 'sqlite_sequence') ORDER BY name",
			)
			.all();
	const bundled = new Database(":memory:");
	await migrate(testD1(bundled), coreMigrations);
	expect(schema(sqlite)).toEqual(schema(bundled));
	expect(sqlite.query("SELECT handle FROM users").all()).toEqual([]);
	expect(
		sqlite
			.query(
				"SELECT name FROM sqlite_schema WHERE name IN ('events', 'event_cursors')",
			)
			.all(),
	).toEqual([]);
});

test("a conflicting schema fails without adopting, dropping or partially creating tables", async () => {
	const sqlite = new Database(":memory:");
	sqlite.run("CREATE TABLE issue_labels (name TEXT)");
	sqlite.run("INSERT INTO issue_labels VALUES ('bug')");
	const db = testD1(sqlite);
	await expect(migrate(db, issueMigrations)).rejects.toThrow(/issue_labels/);
	expect(sqlite.query("SELECT * FROM issue_labels").values()).toEqual([
		["bug"],
	]);
	expect(sqlite.query("SELECT * FROM _migrations").all()).toEqual([]);
	expect(
		sqlite
			.query("SELECT name FROM sqlite_schema WHERE name = 'comments'")
			.all(),
	).toEqual([]);
});

test("agent identity, attribution, conflict and expiry work without an account directory", async () => {
	const { sqlite, engine, work, pokes } = await setup();
	expect(
		sqlite
			.query("SELECT name FROM sqlite_schema WHERE name = 'users'")
			.all(),
	).toEqual([]);
	const client = engine.forActor(structuredClone(agent));
	const taken = await client.nextIssue("web");
	expect(taken).toMatchObject({ key: "WEB-1", renewed: false });
	const renewal = await client.claimIssue("WEB-1");
	expect(renewal.renewed).toBe(true);
	await client.addComment("WEB-1", "On it");
	const detail = await work.getIssue("WEB-1");
	expect(detail.events.map((event) => event.kind)).toEqual([
		"commented",
		"updated",
		"claimed",
		"created",
	]);
	expect(detail.lease).toEqual({
		holderId: "jane",
		label: "Laptop",
		expiresAt: taken!.expiresAt,
	});
	expect((await work.listComments("WEB-1"))[0]).toMatchObject({
		authorId: "jane",
		label: "Laptop",
		via: "agent",
	});
	expect((await work.listIssues())[0]!.lease?.label).toBe("Laptop");
	const failure = await work.claimIssue("WEB-1").catch((error) => error);
	expect(failure).toBeInstanceOf(LeaseHeld);
	expect(failure).toMatchObject({
		holderId: "jane",
		label: "Laptop",
		key: "WEB-1",
		expiresAt: taken!.expiresAt,
		action: "claim",
	});
	expect(JSON.stringify(failure)).not.toContain(agent.credentialId);
	const injected = { stateId: detail.stateId, force: true };
	await expect(
		engine.forActor(other).releaseIssue("WEB-1", injected),
	).rejects.toMatchObject({ action: "release", status: 409 });
	expect(pokes).toEqual([1, 2, 3, 4, 5]);
	await work.releaseIssue("WEB-1");
	expect((await client.pullTeam("web", 5)).issues[0]!.lease).toBeNull();
	await engine.forActor(other).claimIssue("WEB-1");
	await work.releaseIssue("WEB-1");
	expect((await work.getIssue("WEB-1")).lease).toBeNull();
});

test("the host can revoke permissions on an existing client, including reads", async () => {
	const { db, pokes } = await setup();
	const grants = new Set<IssuePermission>(["issues.read"]);
	const actor: Author = { ...agent };
	const client = createIssues({
		db,
		now,
		authorize: async (who, permission) =>
			who.credentialId === agent.credentialId && grants.has(permission),
	}).forActor(actor);
	actor.credentialId = "mutated";
	expect(await client.listTeams()).toEqual([{ key: "WEB", name: "Web" }]);
	await expect(
		client.createTeam({ key: "B", name: "Other" }),
	).rejects.toMatchObject({ status: 403 });
	await expect(client.claimIssue("WEB-1")).rejects.toMatchObject({
		status: 403,
	});
	grants.clear();
	await expect(client.getIssue("WEB-1")).rejects.toMatchObject({
		status: 403,
	});
	await expect(client.pullTeam("WEB")).rejects.toMatchObject({ status: 403 });
	await expect(client.expireLeases()).rejects.toMatchObject({ status: 403 });
	expect(pokes).toEqual([1, 2]);
	grants.add("issues.write");
	expect((await client.claimIssue("WEB-1")).version).toBe(3);
});

test("concurrent agents produce one winner and one structured conflict", async () => {
	const { engine, pokes, work } = await setup();
	const results = await Promise.allSettled(
		[agent, other].map((actor) =>
			engine.forActor(actor).claimIssue("WEB-1"),
		),
	);
	expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	const lost = results.find((r) => r.status === "rejected");
	expect(lost?.reason).toBeInstanceOf(LeaseHeld);
	expect(pokes).toEqual([1, 2, 3]);
	expect(
		(await work.getIssue("WEB-1")).events.filter(
			(e) => e.kind === "claimed",
		),
	).toHaveLength(1);
});

test("failure writing claim history rolls back the lease, ownership and version together", async () => {
	const { sqlite, engine, pokes, work } = await setup();
	sqlite.run(
		"CREATE TRIGGER fail_claim BEFORE INSERT ON issue_events WHEN NEW.kind = 'claimed' BEGIN SELECT RAISE(ABORT, 'history failed'); END",
	);
	await expect(engine.forActor(agent).claimIssue("WEB-1")).rejects.toThrow(
		/history failed/,
	);
	const after = await work.pullTeam("WEB");
	expect(after.version).toBe(2);
	expect(after.issues[0]).toMatchObject({ lease: null, assigneeId: null });
	expect(pokes).toEqual([1, 2]);
});

test("a host can reuse a session key for different people without sharing a lease", async () => {
	const { engine, work } = await setup();
	await engine.forActor(agent).claimIssue("WEB-1");
	const client = engine.forActor({
		...other,
		credentialId: agent.credentialId,
	});
	await expect(client.claimIssue("WEB-1")).rejects.toBeInstanceOf(LeaseHeld);
	await client.addComment("WEB-1", "Reviewing");
	expect((await work.listComments("WEB-1"))[0]?.label).toBeNull();
	await expect(client.releaseIssue("WEB-1")).rejects.toBeInstanceOf(
		LeaseHeld,
	);
});

test("a notification failure leaves the write committed and readable", async () => {
	const { db, work } = await setup();
	const client = createIssues({
		db,
		now,
		authorize: () => true,
		onWrite() {
			throw new Error("offline");
		},
	}).forActor(agent);
	const log = spyOn(console, "error").mockImplementation(() => {});
	try {
		const result = await client.updateIssue("WEB-1", {
			title: "Confirmed",
		});
		expect(result.version).toBe(3);
		expect(log).toHaveBeenCalledTimes(1);
	} finally {
		log.mockRestore();
	}
	expect((await work.pullTeam("WEB", 2)).issues[0]?.title).toBe("Confirmed");
});

test("a damaged combined schema is not marked as an adopted baseline", async () => {
	const sqlite = new Database(":memory:");
	const db = testD1(sqlite);
	await migrate(db, [coreMigrations[0]!]);
	sqlite.run("DROP INDEX issues_team_version_idx");
	await expect(migrate(db, issueMigrations)).rejects.toThrow(
		/issues_team_version_idx/,
	);
	expect(sqlite.query("SELECT id FROM _migrations").values()).toEqual([
		[coreMigrations[0]!.id],
	]);
});

test("overview counts only open work, scoped to the caller and including empty teams", async () => {
	const { work, engine } = await setup();
	await work.createTeam({ key: "APP", name: "App" });
	const states = await work.listStates("WEB");
	const state = (category: string) =>
		states.find((s) => s.category === category)!.id;
	await work.updateIssue("WEB-1", {
		assigneeId: "jane",
		stateId: state("started"),
	});
	await work.createIssue({
		team: "WEB",
		title: "Review",
		stateId: state("review"),
	});
	expect(await work.listTeams({ overview: true })).toEqual([
		{
			key: "APP",
			name: "App",
			open: 0,
			inProgress: 0,
			inReview: 0,
			agentReady: 0,
			yours: 0,
		},
		{
			key: "WEB",
			name: "Web",
			open: 2,
			inProgress: 1,
			inReview: 1,
			agentReady: 1,
			yours: 1,
		},
	]);
	expect(
		(await engine.forActor(other).listTeams({ overview: true }))[1]?.yours,
	).toBe(0);
	await work.updateIssue("WEB-1", { stateId: state("done") });
	expect((await work.listTeams({ overview: true }))[1]).toMatchObject({
		open: 1,
		inProgress: 0,
		agentReady: 0,
		yours: 0,
	});
});
