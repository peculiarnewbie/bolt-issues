import { describe, expect, spyOn, test } from "bun:test";
import { flush } from "solid-js";
import type { SyncedIssue, TeamPull } from "@bolt-issues/core/wire";
import {
	applyPull,
	createIssueCache,
	emptyState,
	httpSource,
	memoryPersister,
	openTeamCache,
	teamCache,
	type LiveHandlers,
	type SyncSource,
	type TeamCache,
} from "../src";

const issue = (n: number, extra: Partial<SyncedIssue> = {}): SyncedIssue => ({
	id: `i${n}`,
	number: n,
	title: `Issue ${n}`,
	stateId: "todo",
	priority: 0,
	assigneeId: null,
	creatorId: "u-jane",
	agentReady: false,
	parentId: null,
	projectId: null,
	startDate: null,
	dueDate: null,
	position: null,
	stateChangedAt: "2026-12-11T00:00:00.000Z",
	createdAt: "2026-12-11T00:00:00.000Z",
	updatedAt: "2026-12-11T00:00:00.000Z",
	closedAt: null,
	version: 1,
	labelIds: [],
	links: [],
	lease: null,
	subIssues: { done: 0, total: 0 },
	...extra,
});

const pulled = (
	version: number,
	issues: SyncedIssue[],
	extra: Partial<TeamPull> = {},
): TeamPull => ({
	mode: "delta",
	version,
	team: { key: "WEB", name: "Web" },
	states: [
		{
			id: "todo",
			name: "Todo",
			category: "unstarted",
			position: 0,
			wipLimit: null,
		},
	],
	labels: [],
	issues,
	deletes: [],
	refs: [],
	...extra,
});

const never = () => false;

describe("applyPull", () => {
	test("an unfinished snapshot cannot replace the cache", () => {
		const state = emptyState();
		const page = pulled(2, [issue(1)], { mode: "snapshot", nextAfter: 1 });
		expect(() => applyPull(state, page, never)).toThrow("snapshot pages");
		expect(state).toEqual(emptyState());
	});

	test("a snapshot replaces the copy, keeping held rows", () => {
		const state = emptyState();
		applyPull(
			state,
			pulled(1, [issue(1), issue(2)], { mode: "snapshot" }),
			never,
		);
		const change = applyPull(
			state,
			pulled(5, [issue(2), issue(3)], { mode: "snapshot" }),
			(id) => id === "i1",
		);
		expect(change.remove).toEqual([]);
		expect([...state.issues.keys()].sort()).toEqual(["i1", "i2", "i3"]);
		expect(change.put.map((row) => row.id)).toEqual(["i3"]);
	});

	test("a delta puts only rows that differ and drops deletes", () => {
		const state = emptyState();
		applyPull(
			state,
			pulled(1, [issue(1), issue(2)], { mode: "snapshot" }),
			never,
		);
		const change = applyPull(
			state,
			pulled(2, [issue(1), issue(2, { title: "Renamed" })], {
				deletes: ["i1"],
			}),
			never,
		);
		expect(change.put.map((row) => row.title)).toEqual(["Renamed"]);
		expect(change.remove).toEqual(["i1"]);
		expect(change.meta).toBeNull();
	});
});

/** A source whose pulls the test answers, and whose pokes it sends. */
function fakeSource() {
	const answers: TeamPull[] = [];
	const sinces: (number | null)[] = [];
	let live: LiveHandlers | null = null;
	const source: SyncSource = {
		async pull(_team, since) {
			sinces.push(since);
			const answer = answers.shift();
			if (!answer) throw new Error("no answer queued");
			return answer;
		},
		live(_team, handlers) {
			live = handlers;
			return () => {
				live = null;
			};
		},
	};
	return { source, answers, sinces, poke: (v: number) => live?.version(v) };
}

/** Waits for the cache's own pulls to finish, without starting one. */
const settle = async (cache: TeamCache) => {
	await cache.loaded;
	await Bun.sleep(1);
	flush();
};

describe("team cache", () => {
	test("paints a legacy copy and repairs it even at the same version", async () => {
		const fake = fakeSource();
		const persister = memoryPersister({
			version: 3,
			needsSnapshot: true,
			meta: { team: { key: "WEB", name: "Web" }, states: [], labels: [] },
			issues: [issue(1)],
			refs: [],
		});
		const cache = openTeamCache("WEB", { source: fake.source, persister });
		await settle(cache);
		expect(cache.store.openIds).toEqual(["i1"]);
		expect(cache.version()).toBeNull();
		fake.answers.push(
			pulled(3, [issue(1), issue(2)], { mode: "snapshot" }),
		);
		await cache.pull();
		flush();
		expect(fake.sinces).toEqual([null, null]);
		expect(cache.store.openIds).toEqual(["i1", "i2"]);
		expect(persister.saved()?.needsSnapshot).toBeFalsy();
		cache.close();
	});

	test("paints the saved copy, then catches up from its version", async () => {
		const fake = fakeSource();
		const persister = memoryPersister({
			version: 3,
			meta: { team: { key: "WEB", name: "Web" }, states: [], labels: [] },
			issues: [issue(1)],
			refs: [],
		});
		fake.answers.push(pulled(4, [issue(2)]));
		const cache = openTeamCache("WEB", { source: fake.source, persister });
		await cache.loaded;
		flush();
		expect(cache.store.byId.i1?.title).toBe("Issue 1");
		await settle(cache);
		expect(fake.sinces).toEqual([3]);
		expect(cache.store.openIds).toEqual(["i1", "i2"]);
		expect(persister.saved()?.version).toBe(4);
		cache.close();
	});

	test("an edit shows at once and survives a pull older than its write", async () => {
		const fake = fakeSource();
		fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
		const cache = openTeamCache("WEB", {
			source: fake.source,
			persister: memoryPersister(),
		});
		await settle(cache);

		let finish!: (value: { version: number }) => void;
		const editing = cache.edit(
			"i1",
			{ title: "Mine" },
			() =>
				new Promise<{ version: number }>(
					(resolve) => (finish = resolve),
				),
		);
		flush();
		expect(cache.store.byId.i1?.title).toBe("Mine");

		// Another tab's pull lands first, from before this write.
		fake.answers.push(
			pulled(2, [issue(1, { title: "Theirs", version: 2 })]),
		);
		await cache.pull();
		flush();
		expect(cache.store.byId.i1?.title).toBe("Mine");

		fake.answers.push(pulled(2, []));
		finish({ version: 3 });
		await editing;
		await Bun.sleep(0);
		fake.answers.push(pulled(3, [issue(1, { title: "Mine", version: 3 })]));
		await cache.pull();
		flush();
		expect(cache.store.byId.i1?.title).toBe("Mine");
		cache.close();
	});

	test("a failed edit puts the fields back", async () => {
		const fake = fakeSource();
		fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
		const cache = openTeamCache("WEB", {
			source: fake.source,
			persister: memoryPersister(),
		});
		await settle(cache);
		fake.answers.push(pulled(1, []));
		await expect(
			cache.edit("i1", { priority: 1 }, async () => {
				throw new Error("offline");
			}),
		).rejects.toThrow("offline");
		flush();
		expect(cache.store.byId.i1?.priority).toBe(0);
		cache.close();
	});

	test("a poke with a newer version pulls", async () => {
		const fake = fakeSource();
		fake.answers.push(pulled(1, [], { mode: "snapshot" }));
		const cache = openTeamCache("WEB", {
			source: fake.source,
			persister: memoryPersister(),
		});
		await settle(cache);
		fake.answers.push(pulled(2, [issue(7)]));
		fake.poke(1);
		fake.poke(2);
		await settle(cache);
		expect(fake.sinces).toEqual([null, 1]);
		expect(cache.store.byNumber[7]).toBe("i7");
		cache.close();
	});
});

test("the registry keeps four teams warm and closes the oldest", () => {
	const closed: string[] = [];
	const open = (team: string) =>
		({ team, close: () => closed.push(team) }) as unknown as TeamCache;
	for (const team of ["A", "B", "C", "D"]) teamCache("u1", team, open);
	teamCache("u1", "A", open);
	teamCache("u1", "E", open);
	expect(closed).toEqual(["B"]);
});

test("a pending title does not hide or persist over a concurrent server edit", async () => {
	const fake = fakeSource();
	const persister = memoryPersister();
	fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
	const cache = openTeamCache("WEB", { source: fake.source, persister });
	await settle(cache);
	const send = Promise.withResolvers<{ version: number }>();
	const editing = cache.edit("i1", { title: "Draft" }, () => send.promise);
	fake.answers.push(
		pulled(2, [issue(1, { title: "Server", priority: 2, version: 2 })]),
	);
	await cache.pull();
	flush();
	expect(cache.store.byId.i1).toMatchObject({ title: "Draft", priority: 2 });
	expect(persister.saved()?.issues[0]).toMatchObject({
		title: "Server",
		priority: 2,
		version: 2,
	});
	fake.answers.push(pulled(2, []));
	send.reject(new Error("refused"));
	await expect(editing).rejects.toThrow("refused");
	await settle(cache);
	expect(cache.store.byId.i1).toMatchObject({ title: "Server", priority: 2 });
	cache.close();
});

test("a pull before the response retires a patch even if the next delta is empty", async () => {
	const fake = fakeSource();
	fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
	const cache = openTeamCache("WEB", {
		source: fake.source,
		persister: memoryPersister(),
	});
	await settle(cache);
	const send = Promise.withResolvers<{ version: number }>();
	const editing = cache.edit(
		"i1",
		{ title: " Trim me " },
		() => send.promise,
	);
	fake.answers.push(pulled(2, [issue(1, { title: "Trim me", version: 2 })]));
	await cache.pull();
	fake.answers.push(pulled(2, []));
	send.resolve({ version: 2 });
	await editing;
	await settle(cache);
	expect(cache.store.byId.i1?.title).toBe("Trim me");
	cache.close();
});

test("a deletion wins over an edit in flight, including after its failure", async () => {
	const fake = fakeSource();
	fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
	const cache = openTeamCache("WEB", {
		source: fake.source,
		persister: memoryPersister(),
	});
	await settle(cache);
	const send = Promise.withResolvers<{ version: number }>();
	const editing = cache.edit("i1", { title: "Draft" }, () => send.promise);
	fake.answers.push(pulled(2, [], { deletes: ["i1"] }));
	await cache.pull();
	flush();
	expect(cache.store.byId.i1).toBeUndefined();
	fake.answers.push(pulled(2, []));
	send.reject(new Error("gone"));
	await expect(editing).rejects.toThrow("gone");
	await settle(cache);
	expect(cache.store.openIds).toEqual([]);
	cache.close();
});

test("a confirmed newer edit supersedes only the overlapping fields of an older draft", () => {
	const cache = createIssueCache();
	cache.apply(pulled(1, [issue(1)], { mode: "snapshot" }));
	const first = cache.begin("i1", { title: "Old draft", priority: 1 });
	const second = cache.begin("i1", { title: "New draft" });
	second.confirm(2);
	cache.apply(pulled(2, [issue(1, { title: "New draft", version: 2 })]));
	expect(cache.visible("i1")).toMatchObject({
		title: "New draft",
		priority: 1,
	});
	first.reject();
	expect(cache.visible("i1")).toMatchObject({
		title: "New draft",
		priority: 0,
	});
});

test("an empty delta can retire an acknowledged patch and request a repaint", () => {
	const cache = createIssueCache();
	cache.apply(pulled(1, [issue(1)], { mode: "snapshot" }));
	cache.begin("i1", { title: "Draft" }).confirm(2);
	expect(cache.visible("i1")?.title).toBe("Draft");
	const change = cache.apply(pulled(2, []));
	expect(change.put.map((row) => row.title)).toEqual(["Issue 1"]);
	expect(cache.visible("i1")?.title).toBe("Issue 1");
});

test("snapshot paging catches up from page one and never persists a partial response", async () => {
	const persister = memoryPersister();
	const source = httpSource("https://example.com");
	const calls: string[] = [];
	const pages = [
		pulled(2, [issue(1)], { mode: "snapshot", nextAfter: 1 }),
		null,
		pulled(2, [issue(1)], { mode: "snapshot", nextAfter: 1 }),
		pulled(4, [issue(2)], { mode: "snapshot" }),
		pulled(4, [issue(3)], { deletes: ["i1"] }),
	];
	const request = spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(
			async (url: URL | RequestInfo) => {
				calls.push(new URL(String(url)).search);
				const page = pages.shift();
				return page
					? Response.json(page)
					: Response.json({ detail: "Interrupted" }, { status: 503 });
			},
			{ preconnect: fetch.preconnect },
		),
	);
	try {
		const cache = openTeamCache("WEB", {
			persister,
			source: { pull: source.pull, live: () => () => {} },
		});
		await settle(cache);
		expect(cache.error()).toBe("Interrupted");
		expect(cache.version()).toBeNull();
		expect(persister.saved()).toBeNull();
		await cache.pull();
		flush();
		expect(calls).toEqual([
			"?snapshotAfter=0",
			"?snapshotAfter=1",
			"?snapshotAfter=0",
			"?snapshotAfter=1",
			"?since=2&snapshotAfter=0",
		]);
		expect(cache.version()).toBe(4);
		expect(cache.store.openIds).toEqual(["i2", "i3"]);
		expect(persister.saved()?.issues.map((row) => row.id)).toEqual([
			"i2",
			"i3",
		]);
		cache.close();
	} finally {
		request.mockRestore();
	}
});
