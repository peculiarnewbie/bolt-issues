import { beforeEach, describe, expect, test } from "bun:test";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
	claimIssue,
	coreMigrations,
	createIssue,
	createTeam,
	expireLeases,
	issueByKey,
	issueEvents,
	leases,
	linkIssue,
	migrate,
	nextIssue,
	releaseIssue,
	statesOfTeam,
	updateIssue,
	type WriteContext,
} from "../src";
import { testD1 } from "./d1";

let clock: Date;
let agent: WriteContext;
let janeInBrowser: WriteContext;
let omar: WriteContext;
let system: WriteContext;
let pokes: [string, number][];
let state: Record<string, string>;

const minutes = (n: number) => {
	clock = new Date(clock.getTime() + n * 60_000);
};

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, coreMigrations);
	clock = new Date("2026-12-11T12:00:00.000Z");
	pokes = [];
	const base = {
		db: drizzle(d1),
		onWrite: (team: string, version: number) =>
			void pokes.push([team, version]),
		now: () => clock,
	};
	agent = {
		...base,
		author: { userId: "u-jane", via: "cli", credentialId: "t-jane-cli" },
	};
	janeInBrowser = {
		...base,
		author: { userId: "u-jane", via: "web", credentialId: "s-jane" },
	};
	omar = {
		...base,
		author: { userId: "u-omar", via: "web", credentialId: "s-omar" },
	};
	system = {
		...base,
		author: { userId: "system", via: "system", credentialId: "system" },
	};
	await createTeam(agent, { key: "WEB", name: "Web" });
	const states = await statesOfTeam(agent.db, "WEB");
	state = Object.fromEntries(states.map((s) => [s.name, s.id]));
});

const issue = (key: string) => issueByKey(agent.db, key);
const lastEvent = async (key: string) => {
	const { id } = await issue(key);
	const [row] = await agent.db
		.select()
		.from(issueEvents)
		.where(eq(issueEvents.issueId, id))
		.orderBy(desc(issueEvents.createdAt), desc(issueEvents.id));
	return row!;
};

describe("claimIssue", () => {
	test("leases, assigns and starts the issue", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		const leased = await claimIssue(agent, "WEB-1", {
			label: "Claude Code",
		});
		expect(leased).toMatchObject({
			key: "WEB-1",
			expiresAt: "2026-12-11T12:30:00.000Z",
			renewed: false,
		});
		const row = await issue("WEB-1");
		expect(row.stateId).toBe(state["In Progress"]!);
		expect(row.assigneeId).toBe("u-jane");
		const [lease] = await agent.db.select().from(leases);
		expect(lease).toMatchObject({
			credentialId: "t-jane-cli",
			holderId: "u-jane",
			label: "Claude Code",
			previousStateId: state.Todo,
		});
		const changed = await lastEvent("WEB-1");
		expect(changed.kind).toBe("updated");
		expect(changed.label).toBe("Claude Code");
		expect(pokes.at(-1)).toEqual(["WEB", leased.version]);
	});

	test("claiming again through the same credential renews it", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		const first = await claimIssue(agent, "WEB-1", {
			label: "Claude Code",
		});
		minutes(10);
		const again = await claimIssue(agent, "WEB-1");
		expect(again.renewed).toBe(true);
		expect(again.expiresAt).toBe("2026-12-11T12:40:00.000Z");
		expect(again.version).toBeGreaterThan(first.version);
		const [lease] = await agent.db.select().from(leases);
		expect(lease!.claimedAt).toBe("2026-12-11T12:00:00.000Z");
		expect(lease!.label).toBe("Claude Code");
		expect(lease!.previousStateId).toBe(state.Todo!);
		const row = await issue("WEB-1");
		expect(row.updatedAt).toBe(lease!.claimedAt);
		expect(row.version).toBe(again.version);
		minutes(31);
		await expireLeases(system);
		expect((await issue("WEB-1")).stateId).toBe(state.Todo!);
	});

	test("returns the expiry it stored, on the real clock too", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		const { now: _, ...realClock } = agent;
		const leased = await claimIssue(realClock, "WEB-1");
		const [lease] = await agent.db.select().from(leases);
		expect(leased.expiresAt).toBe(lease!.expiresAt);
	});

	test("refuses another credential, naming the holder", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		await expect(claimIssue(omar, "WEB-1")).rejects.toMatchObject({
			status: 409,
			message: expect.stringContaining(
				"WEB-1 is leased by Claude Code (for u-jane) until 12:30 UTC.",
			),
		});
		// Even the same person, through another session.
		await expect(claimIssue(janeInBrowser, "WEB-1")).rejects.toMatchObject({
			status: 409,
		});
	});

	test("refuses a done issue", async () => {
		await createIssue(omar, {
			team: "WEB",
			title: "Shipped",
			stateId: state.Done!,
		});
		await expect(claimIssue(agent, "WEB-1")).rejects.toMatchObject({
			status: 409,
			message: expect.stringContaining("WEB-1 is Done."),
		});
	});

	test("a lease that ran out can be taken, keeping where it came from", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		minutes(31);
		const taken = await claimIssue(omar, "WEB-1");
		expect(taken.renewed).toBe(false);
		const [lease] = await agent.db.select().from(leases);
		expect(lease).toMatchObject({
			credentialId: "s-omar",
			label: null,
			previousStateId: state.Todo,
			claimedAt: clock.toISOString(),
		});
	});
});

describe("writes while leased", () => {
	test("renew the lease and carry its label, through that credential only", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		minutes(20);
		await updateIssue(agent, "WEB-1", { priority: 2 });
		const [renewed] = await agent.db.select().from(leases);
		expect(renewed!.expiresAt).toBe("2026-12-11T12:50:00.000Z");
		expect((await lastEvent("WEB-1")).label).toBe("Claude Code");

		minutes(5);
		await updateIssue(janeInBrowser, "WEB-1", { priority: 3 });
		const [kept] = await agent.db.select().from(leases);
		expect(kept!.expiresAt).toBe("2026-12-11T12:50:00.000Z");
		expect((await lastEvent("WEB-1")).label).toBeNull();
	});
});

describe("releaseIssue", () => {
	test("ends the lease and moves the issue in one write", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		await releaseIssue(agent, "WEB-1", { stateId: state["In Review"]! });
		expect(await agent.db.select().from(leases)).toEqual([]);
		expect((await issue("WEB-1")).stateId).toBe(state["In Review"]!);
		const events = await agent.db
			.select({ kind: issueEvents.kind, label: issueEvents.label })
			.from(issueEvents);
		expect(events).toContainEqual({
			kind: "released",
			label: "Claude Code",
		});
	});

	test("only the holder, their person, or a team admin may", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		await expect(releaseIssue(omar, "WEB-1")).rejects.toMatchObject({
			status: 409,
			message: expect.stringContaining("Only the person it works for"),
		});
		await releaseIssue(omar, "WEB-1", { force: true });
		expect(await agent.db.select().from(leases)).toEqual([]);

		await claimIssue(agent, "WEB-1");
		await releaseIssue(janeInBrowser, "WEB-1");
		expect(await agent.db.select().from(leases)).toEqual([]);
	});

	test("releasing what nobody holds writes nothing", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		const before = pokes.length;
		const { version } = await releaseIssue(agent, "WEB-1");
		expect(pokes.length).toBe(before);
		expect(version).toBe(pokes.at(-1)![1]);
	});
});

describe("nextIssue", () => {
	test("takes todo before backlog, urgent first, skipping held ones", async () => {
		const make = (title: string, extra: object = {}) =>
			createIssue(omar, {
				team: "WEB",
				title,
				agentReady: true,
				...extra,
			});
		await make("Low todo", { priority: 4 });
		await make("Urgent backlog", { priority: 1, stateId: state.Backlog! });
		await make("Not ready", { priority: 1, agentReady: false });
		await make("No priority todo");
		await make("Urgent todo", { priority: 1 });
		await make("Done", { priority: 1, stateId: state.Done! });

		const order: (string | undefined)[] = [];
		for (let i = 0; i < 4; i++) {
			order.push((await nextIssue(agent, "web"))?.title);
		}
		expect(order).toEqual([
			"Urgent todo",
			"Low todo",
			"No priority todo",
			"Urgent backlog",
		]);
		expect(await nextIssue(agent, "WEB")).toBeNull();
	});
});

describe("expireLeases", () => {
	test("puts a started issue back where it came from", async () => {
		await createIssue(omar, { team: "WEB", title: "Fix login" });
		await claimIssue(agent, "WEB-1", { label: "Claude Code" });
		minutes(29);
		expect(await expireLeases(system)).toEqual({ expired: 0 });
		minutes(2);
		expect(await expireLeases(system)).toEqual({ expired: 1 });
		expect(await agent.db.select().from(leases)).toEqual([]);
		expect((await issue("WEB-1")).stateId).toBe(state.Todo!);
		const events = await agent.db
			.select({ kind: issueEvents.kind, actorId: issueEvents.actorId })
			.from(issueEvents);
		expect(events).toContainEqual({
			kind: "lease_expired",
			actorId: "system",
		});
		expect(await expireLeases(system)).toEqual({ expired: 0 });
	});

	test("leaves an issue a person moved, or one a pull request fixes", async () => {
		await createIssue(omar, { team: "WEB", title: "Moved on" });
		await createIssue(omar, { team: "WEB", title: "Has a PR" });
		await claimIssue(agent, "WEB-1");
		await claimIssue(agent, "WEB-2");
		await updateIssue(omar, "WEB-1", { stateId: state["In Review"]! });
		await linkIssue(agent, "WEB-2", {
			target: "github:acme/web#12",
			role: "fixes",
		});
		minutes(31);
		expect(await expireLeases(system)).toEqual({ expired: 2 });
		expect((await issue("WEB-1")).stateId).toBe(state["In Review"]!);
		expect((await issue("WEB-2")).stateId).toBe(state["In Progress"]!);
	});
});

test("six agents racing on the same queue all find work", async () => {
	const callers = Array.from({ length: 6 }, (_, i) => ({
		...agent,
		author: { ...agent.author, credentialId: "agent-" + i },
	}));
	for (const caller of callers) {
		await createIssue(omar, {
			team: "WEB",
			title: caller.author.credentialId,
			agentReady: true,
		});
	}
	const results = await Promise.all(callers.map((c) => nextIssue(c, "WEB")));
	expect(results.map((r) => r?.key).sort()).toEqual([
		"WEB-1",
		"WEB-2",
		"WEB-3",
		"WEB-4",
		"WEB-5",
		"WEB-6",
	]);
	expect(await nextIssue(omar, "WEB")).toBeNull();
});
