import { describe, expect, test } from "bun:test";
import type { SyncedIssue, TeamPull } from "@bolt-issues/core/wire";
import {
	createApiClient,
	createDirectoryStore,
	createMutationController,
	createSessionStore,
	detailOf,
	initialsOf,
	resolveWorkspaceOrigin,
	safeReturnPath,
	saved,
	SESSION_STORAGE_KEY,
	type Me,
} from "../src/api";
import {
	createTeamRegistry,
	memoryPersister,
	openTeamStore,
	type LiveHandlers,
	type SyncSource,
} from "../src/store";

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
	return {
		source,
		answers,
		sinces,
		poke: (v: number) => live?.version(v),
		setStatus: (status: "connecting" | "live" | "offline") =>
			live?.status(status),
	};
}

describe("framework-agnostic team store", () => {
	test("exposes referentially stable immutable snapshots for useSyncExternalStore", async () => {
		const fake = fakeSource();
		fake.answers.push(
			pulled(1, [issue(1), issue(2)], { mode: "snapshot" }),
		);
		const controller = openTeamStore("WEB", {
			source: fake.source,
			persister: memoryPersister(),
		});
		let notifications = 0;
		const unsubscribe = controller.subscribe(() => notifications++);

		await controller.loaded;
		const snap1 = controller.getSnapshot();
		expect(snap1.synced).toBe(true);
		expect(snap1.version).toBe(1);
		expect(snap1.store.openIds).toEqual(["i1", "i2"]);
		expect(controller.getSnapshot()).toBe(snap1);

		// Empty delta at same version should not trigger a re-render.
		const beforeNoop = notifications;
		fake.answers.push(pulled(1, []));
		await controller.pull();
		expect(notifications).toBe(beforeNoop);
		expect(controller.getSnapshot()).toBe(snap1);

		// Updating one row keeps unchanged row references intact.
		fake.answers.push(
			pulled(2, [issue(1, { title: "Updated", version: 2 })]),
		);
		await controller.pull();
		const snap2 = controller.getSnapshot();
		expect(snap2).not.toBe(snap1);
		expect(snap2.store.byId.i1?.title).toBe("Updated");
		expect(snap2.store.byId.i2).toBe(snap1.store.byId.i2);
		expect(snap2.store.openIds).toBe(snap1.store.openIds);

		// Status notifications work and unsubscribe stops delivery.
		const beforeStatus = notifications;
		fake.setStatus("live");
		expect(notifications).toBe(beforeStatus + 1);
		expect(controller.getSnapshot().status).toBe("live");
		unsubscribe();
		fake.setStatus("offline");
		expect(notifications).toBe(beforeStatus + 1);
		controller.close();
	});

	test("optimistic edit notifies subscribers immediately and rolls back on error", async () => {
		const fake = fakeSource();
		fake.answers.push(pulled(1, [issue(1)], { mode: "snapshot" }));
		const controller = openTeamStore("WEB", {
			source: fake.source,
			persister: memoryPersister(),
		});
		await controller.loaded;

		const titles: (string | undefined)[] = [];
		controller.subscribe(() => {
			titles.push(controller.getSnapshot().store.byId.i1?.title);
		});

		fake.answers.push(pulled(1, []));
		await expect(
			controller.edit("i1", { title: "Optimistic" }, async () => {
				expect(controller.getSnapshot().store.byId.i1?.title).toBe(
					"Optimistic",
				);
				throw new Error("denied");
			}),
		).rejects.toThrow("denied");
		expect(controller.getSnapshot().store.byId.i1?.title).toBe("Issue 1");
		expect(titles).toEqual(["Optimistic", "Issue 1"]);
		controller.close();
	});

	test("createTeamRegistry keeps four warm entries and evicts oldest", () => {
		const closed: string[] = [];
		const registry = createTeamRegistry((team) => ({
			team,
			close: () => closed.push(team),
		}));
		for (const team of ["A", "B", "C", "D"]) registry.get("u1", team);
		registry.get("u1", "A");
		registry.get("u1", "E");
		expect(closed).toEqual(["B"]);
		registry.closeAll();
		expect(closed).toEqual(["B", "C", "D", "A", "E"]);
	});
});

describe("api, mutation, session and directory helpers", () => {
	test("detailOf and saved unwrap problem details", () => {
		expect(detailOf({ value: { detail: "Not found" } })).toBe("Not found");
		expect(detailOf(null)).toBe("That didn't work. Try again.");
		expect(saved({ data: { ok: true }, error: null })).toEqual({
			ok: true,
		});
		expect(() =>
			saved({ data: null, error: { value: { detail: "Conflict" } } }),
		).toThrow("Conflict");
	});

	test("createMutationController reuses Mutation-Id across retries of the same payload", async () => {
		const ctrl = createMutationController();
		const ids: string[] = [];
		const states: { pending: boolean; error: string }[] = [];
		ctrl.subscribe(() => states.push({ ...ctrl.getSnapshot() }));

		await ctrl.run({ title: "A" }, async (opts) => {
			ids.push(opts.headers["mutation-id"]);
			throw new Error("network");
		});
		expect(ctrl.getSnapshot()).toEqual({
			pending: false,
			error: "network",
		});

		await ctrl.run({ title: "A" }, async (opts) => {
			ids.push(opts.headers["mutation-id"]);
		});
		expect(ids[0]).toBe(ids[1]);
		expect(ctrl.getSnapshot()).toEqual({ pending: false, error: "" });

		await ctrl.run({ title: "A" }, async (opts) => {
			ids.push(opts.headers["mutation-id"]);
		});
		expect(ids[2]).not.toBe(ids[1]);
		expect(states.length).toBeGreaterThan(0);
	});

	test("createApiClient sends typed requests and parses errors", async () => {
		const calls: {
			url: string;
			method: string | undefined;
			headers: Headers;
		}[] = [];
		const fetchImpl = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const url = String(input);
			calls.push({
				url,
				method: init?.method,
				headers: new Headers(init?.headers),
			});
			if (url.includes("/api/v1/teams")) {
				return Response.json(
					{ detail: "Duplicate key" },
					{ status: 409 },
				);
			}
			return Response.json({
				name: "bolt-issues",
				modules: ["issues"],
				signIn: ["local"],
			});
		}) as unknown as typeof fetch;

		const client = createApiClient("https://issues.example", fetchImpl);
		const meta = await client.getMeta();
		expect(meta.data?.signIn).toEqual(["local"]);
		expect(meta.error).toBeNull();

		const created = await client.createTeam(
			{ key: "WEB", name: "Web" },
			{ headers: { "mutation-id": "m-1" } },
		);
		expect(created.data).toBeNull();
		expect(created.status).toBe(409);
		expect(detailOf(created.error)).toBe("Duplicate key");
		expect(calls[1]?.headers.get("mutation-id")).toBe("m-1");
	});

	test("createSessionStore caches in storage, refreshes in background and handles 401/signOut", async () => {
		const backing = new Map<string, string>();
		const storage = {
			getItem: (key: string) => backing.get(key) ?? null,
			setItem: (key: string, value: string) => {
				backing.set(key, value);
			},
			removeItem: (key: string) => {
				backing.delete(key);
			},
		};
		const jane: Me = {
			id: "u-jane",
			name: "Jane",
			email: "jane@example.com",
			avatarUrl: null,
			role: "admin",
			disabled: false,
			via: "local",
			permissions: ["issues.read", "issues.write"],
		};
		let nextResponse: { data: Me | null; status: number } = {
			data: jane,
			status: 200,
		};
		const navigated: string[] = [];
		const forgotten: string[] = [];
		let signedOutCount = 0;
		let signOutUrl = "";

		const store = createSessionStore({
			storage,
			fetchMe: async () => nextResponse,
			postSignOut: async () => {
				signedOutCount++;
				return { data: signOutUrl ? { url: signOutUrl } : {} };
			},
			forgetCaches: async (owner) => {
				forgotten.push(owner);
			},
			onNavigate: (url) => navigated.push(url),
		});

		expect(await store.session()).toEqual(jane);
		expect(store.getSnapshot()).toEqual(jane);
		expect(backing.has(SESSION_STORAGE_KEY)).toBe(true);

		await store.signOut();
		expect(signedOutCount).toBe(1);
		expect(forgotten).toEqual(["u-jane"]);
		expect(navigated).toEqual(["/sign-in"]);
		expect(store.getSnapshot()).toBeNull();

		signOutUrl = "https://app.example/sign-out";
		await store.signOut();
		expect(navigated.at(-1)).toBe(signOutUrl);

		expect(
			resolveWorkspaceOrigin(
				{
					site: "https://site.example",
					workspace: "https://app.example",
				},
				"https://site.example",
			),
		).toBe("https://app.example");
		expect(safeReturnPath("/WEB")).toBe("/WEB");
		expect(safeReturnPath("//evil.example")).toBe("/");
	});

	test("createDirectoryStore scopes teams and people to the signed-in owner", async () => {
		let currentMe: Me | null = {
			id: "u-jane",
			name: "Jane Doe",
			email: "jane@example.com",
			avatarUrl: null,
			role: "member",
			disabled: false,
			via: "local",
			permissions: ["issues.read"],
		};
		const dir = createDirectoryStore({
			getMe: () => currentMe,
			fetchTeams: async () => ({
				data: [{ key: "WEB", name: "Web", open: 3 }],
				error: null,
			}),
			fetchPeople: async () => ({
				data: {
					people: [
						{
							id: "u-alex",
							name: "Alex",
							email: "alex@example.com",
							avatarUrl: null,
							role: "member",
							disabled: false,
						},
					],
				},
			}),
		});

		dir.loadDirectory("u-jane");
		await Bun.sleep(1);
		expect(dir.getSnapshot().teams).toEqual([
			{ key: "WEB", name: "Web", open: 3 },
		]);
		expect(dir.nameOf("u-alex")).toBe("Alex");
		expect(dir.nameOf("u-jane")).toBe("Jane Doe");
		expect(dir.nameOf(null)).toBe("Unassigned");
		expect(dir.nameOf("u-missing")).toBe("Unknown user");
		expect(initialsOf("Jane Doe")).toBe("JD");

		currentMe = null;
		expect(dir.getSnapshot().teams).toBeUndefined();
		expect(dir.getSnapshot().members).toEqual([]);
	});
});
