import { beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
	coreMigrations,
	createIssue,
	createTeam,
	DELTA_LIMIT,
	deleteIssue,
	issueEvents,
	issues,
	labels,
	leases,
	migrate,
	newId,
	pullTeam,
	teams,
	updateIssue,
	type WriteContext,
} from "../src";
import { testD1 } from "./d1";

const NOW = "2026-12-11T12:00:00.000Z";
let context: WriteContext;
let pokes: [string, number][];

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, coreMigrations);
	pokes = [];
	context = {
		db: drizzle(d1),
		author: {
			userId: "u-jane",
			via: "Executor",
			credentialId: "t-jane",
			label: "Claude Code",
		},
		onWrite: (team, version) => void pokes.push([team, version]),
		now: () => new Date(NOW),
	};
	await createTeam(context, { key: "web", name: "Web" });
});

const pull = (since: number | null) =>
	pullTeam(context.db, "WEB", since, { now: NOW });

const stateNamed = async (name: string) =>
	(await pull(null)).states.find((s) => s.name === name)!.id;

describe("writes", () => {
	test("each write bumps the version once and pokes the team", async () => {
		const a = await createIssue(context, { team: "WEB", title: "First" });
		const b = await createIssue(context, { team: "WEB", title: "Second" });
		expect([a.key, b.key]).toEqual(["WEB-1", "WEB-2"]);
		expect([a.version, b.version]).toEqual([2, 3]);
		expect(pokes).toEqual([
			["WEB", 1],
			["WEB", 2],
			["WEB", 3],
		]);
	});

	test("a write that changes nothing doesn't bump", async () => {
		const { version } = await createIssue(context, {
			team: "WEB",
			title: "Same",
		});
		const again = await updateIssue(context, "WEB-1", { title: " Same " });
		expect(again.version).toBe(version);
	});

	test("history records the agent and the client", async () => {
		await createIssue(context, { team: "WEB", title: "Logged" });
		await updateIssue(context, "WEB-1", { priority: 2 });
		const rows = await context.db.select().from(issueEvents);
		expect(rows.map((r) => [r.kind, r.via, r.label])).toEqual([
			["created", "Executor", "Claude Code"],
			["updated", "Executor", "Claude Code"],
		]);
		expect(rows[1]!.detail).toEqual({ priority: { from: 0, to: 2 } });
	});

	test("refusals say what to do", async () => {
		await expect(
			updateIssue(context, "WEB-9", { title: "x" }),
		).rejects.toThrow("There's no issue WEB-9.");
		await expect(
			createTeam(context, { key: "web", name: "Again" }),
		).rejects.toThrow("There's already a team WEB.");
		await expect(
			createIssue(context, { team: "WEB", title: "  " }),
		).rejects.toThrow("An issue needs a title.");
	});
});

describe("pull", () => {
	test("a first pull is a snapshot of the open issues", async () => {
		await createIssue(context, { team: "WEB", title: "Open" });
		await createIssue(context, {
			team: "WEB",
			title: "Shipped",
			stateId: await stateNamed("Done"),
		});
		const first = await pull(null);
		expect(first.mode).toBe("snapshot");
		expect(first.states.map((s) => s.category)).toEqual([
			"backlog",
			"unstarted",
			"started",
			"review",
			"done",
			"canceled",
		]);
		expect(first.issues.map((i) => i.title)).toEqual(["Open"]);
	});

	test("a pull at the current version returns nothing new", async () => {
		const { version } = await createIssue(context, {
			team: "WEB",
			title: "One",
		});
		const same = await pull(version);
		expect([same.mode, same.issues.length, same.version]).toEqual([
			"delta",
			0,
			version,
		]);
	});

	test("a delta has the changed rows, closed ones included", async () => {
		await createIssue(context, { team: "WEB", title: "Untouched" });
		const { version } = await createIssue(context, {
			team: "WEB",
			title: "Will close",
		});
		await updateIssue(context, "WEB-2", {
			stateId: await stateNamed("Done"),
		});
		const delta = await pull(version);
		expect(delta.mode).toBe("delta");
		expect(delta.issues.map((i) => [i.title, i.closedAt])).toEqual([
			["Will close", NOW],
		]);
	});

	test("a delete reaches deltas as a tombstone", async () => {
		const { id, version } = await createIssue(context, {
			team: "WEB",
			title: "Gone",
		});
		await deleteIssue(context, "WEB-1");
		const delta = await pull(version);
		expect(delta.deletes).toEqual([id]);
		expect((await pull(null)).issues).toEqual([]);
	});

	test("too many changes, or a version from the future, get a snapshot", async () => {
		const ahead = await pull(999);
		expect(ahead.mode).toBe("snapshot");
		const [stateId] = (await pull(null)).states.map((s) => s.id);
		await context.db.batch([
			context.db
				.update(teams)
				.set({ version: sql`version + 1` })
				.where(eq(teams.key, "WEB")),
			context.db.insert(issues).values(
				Array.from({ length: DELTA_LIMIT + 1 }, (_, n) => ({
					id: newId(),
					team: "WEB",
					number: n + 1,
					title: `Bulk ${n}`,
					stateId: stateId!,
					creatorId: "u-jane",
					stateChangedAt: NOW,
					createdAt: NOW,
					updatedAt: NOW,
					version: 2,
				})),
			),
		]);
		const behind = await pull(1);
		expect([behind.mode, behind.issues.length]).toEqual([
			"snapshot",
			DELTA_LIMIT + 1,
		]);
	});

	test("lists get labels, sub-issue counts and live leases", async () => {
		const labelId = newId();
		await context.db
			.insert(labels)
			.values({ id: labelId, team: "WEB", name: "bug", color: "#d33" });
		await createIssue(context, {
			team: "WEB",
			title: "Parent",
			labelIds: [labelId],
		});
		await createIssue(context, {
			team: "WEB",
			title: "A",
			parentKey: "WEB-1",
		});
		await createIssue(context, {
			team: "WEB",
			title: "B",
			parentKey: "WEB-1",
			stateId: await stateNamed("Done"),
		});
		const [parent] = await context.db
			.select({ id: issues.id })
			.from(issues)
			.where(eq(issues.number, 1));
		await context.db.insert(leases).values([
			{
				issueId: parent!.id,
				credentialId: "c",
				holderId: "u-jane",
				label: "Claude Code",
				via: "Executor",
				previousStateId: "s",
				claimedAt: NOW,
				expiresAt: "2026-12-11T12:30:00.000Z",
			},
		]);
		const listed = (await pull(null)).issues.find((i) => i.number === 1)!;
		expect(listed.labelIds).toEqual([labelId]);
		expect(listed.subIssues).toEqual({ done: 1, total: 2 });
		expect(listed.lease).toEqual({
			holderId: "u-jane",
			label: "Claude Code",
			expiresAt: "2026-12-11T12:30:00.000Z",
		});
		const later = await pullTeam(context.db, "WEB", null, {
			now: "2026-12-11T13:00:00.000Z",
		});
		expect(later.issues.find((i) => i.number === 1)!.lease).toBeNull();
	});
});
