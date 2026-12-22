import { describe, expect, test } from "bun:test";
import {
	createMutationController,
	type Me,
	type Meta,
} from "@bolt-issues/client/api";
import {
	memoryPersister,
	openTeamStore,
	type SyncSource,
} from "@bolt-issues/client/store";
import { defaults, issueGroups } from "@bolt-issues/client/views";
import type { SyncedIssue, TeamPull } from "@bolt-issues/core/wire";
import { renderToStaticMarkup } from "react-dom/server";
import { PriorityGlyph, StateGlyph } from "../src/components/glyphs";
import { IssueList } from "../src/components/issue-list";
import { Labels } from "../src/components/labels";
import { Properties } from "../src/components/properties";
import { Schedule } from "../src/components/schedule";
import { TeamTabs } from "../src/components/team-tabs";
import {
	createMetaStore,
	useMutation,
	useTeamStoreController,
} from "../src/hooks";
import {
	getEnabledModuleNavItems,
	isModuleEnabled,
	matchEnabledModuleRoute,
	moduleNavItems,
	moduleRoutes,
	registerModuleExtension,
} from "../src/modules";
import {
	isActivePath,
	Link,
	matchAppRoute,
	parseLocation,
	RouterProvider,
} from "../src/router";

const now = "2026-06-15T12:00:00Z";

function makeIssue(
	number: number,
	overrides: Partial<SyncedIssue> = {},
): SyncedIssue {
	return {
		id: `issue-${number}`,
		number,
		title: `Issue ${number}`,
		priority: 2,
		stateId: "todo",
		creatorId: "jane",
		assigneeId: "jane",
		labelIds: ["bug"],
		links: [],
		lease: null,
		agentReady: false,
		parentId: null,
		projectId: null,
		position: null,
		createdAt: now,
		updatedAt: now,
		stateChangedAt: now,
		startDate: "2026-06-10",
		dueDate: "2026-06-20",
		closedAt: null,
		subIssues: { total: 2, done: 1 },
		version: 1,
		...overrides,
	};
}

function makePull(issues: SyncedIssue[]): TeamPull {
	return {
		mode: "snapshot",
		version: 3,
		team: { key: "WEB", name: "Web" },
		states: [
			{
				id: "todo",
				name: "Todo",
				category: "unstarted",
				position: 0,
				wipLimit: null,
			},
			{
				id: "active",
				name: "In Progress",
				category: "started",
				position: 1,
				wipLimit: 1,
			},
			{
				id: "done",
				name: "Done",
				category: "done",
				position: 2,
				wipLimit: null,
			},
		],
		labels: [
			{
				id: "bug",
				name: "Bug",
				color: "#d93f0b",
				description: "Something is broken",
			},
		],
		issues,
		deletes: [],
		refs: [],
	};
}

function mockSource(pullData: TeamPull): SyncSource {
	return {
		async pull() {
			return pullData;
		},
		live(_team, handlers) {
			handlers.status("live");
			return () => {};
		},
	};
}

describe("router helpers", () => {
	test("matches home, sign-in, team, labels, issue, docs and fallback routes", () => {
		expect(matchAppRoute("/")).toEqual({ kind: "home" });
		expect(
			matchAppRoute("/sign-in", "?return=%2FWEB&error=Expired"),
		).toEqual({
			kind: "sign-in",
			returnTo: "/WEB",
			error: "Expired",
		});
		expect(matchAppRoute("/web")).toEqual({
			kind: "team",
			team: "WEB",
			labels: false,
		});
		expect(matchAppRoute("/web", "?tab=labels")).toEqual({
			kind: "team",
			team: "WEB",
			labels: true,
		});
		expect(matchAppRoute("/web/labels")).toEqual({
			kind: "team",
			team: "WEB",
			labels: true,
		});
		expect(matchAppRoute("/issue/web-42")).toEqual({
			kind: "issue",
			key: "WEB-42",
			team: "WEB",
			number: 42,
		});
		expect(matchAppRoute("/issue/not-a-key")).toEqual({
			kind: "not-found",
		});
		expect(matchAppRoute("/docs/agents")).toEqual({
			kind: "docs",
			topic: "agents",
		});
		expect(matchAppRoute("/tokens")).toEqual({ kind: "tokens" });
		expect(matchAppRoute("/TOKENS")).toMatchObject({ kind: "team" });
		expect(matchAppRoute("/welcome")).toEqual({ kind: "welcome" });
		expect(matchAppRoute("/unknown/deep/path")).toEqual({
			kind: "not-found",
		});
	});

	test("parses location and evaluates active link states", () => {
		expect(parseLocation("/WEB/labels?foo=1#top")).toEqual({
			pathname: "/WEB/labels",
			search: "?foo=1",
			hash: "#top",
			href: "/WEB/labels?foo=1#top",
		});
		expect(isActivePath("/", "/", true)).toBe(true);
		expect(isActivePath("/WEB", "/", true)).toBe(false);
		expect(isActivePath("/WEB/labels", "/WEB", false)).toBe(true);
		expect(isActivePath("/WEB/labels", "/WEB", true)).toBe(false);
	});

	test("Link renders active data-status inside RouterProvider", () => {
		const html = renderToStaticMarkup(
			<RouterProvider initialUrl="/WEB">
				<Link to="/WEB" activeExact>
					Web
				</Link>
				<Link to="/" activeExact>
					Home
				</Link>
			</RouterProvider>,
		);
		expect(html).toContain('href="/WEB" data-status="active"');
		expect(html).not.toContain('href="/" data-status="active"');
	});
});

describe("module extension registry", () => {
	// Not a real module: its routes would already be registered.
	test("gates module nav items and routes on /api/v1/meta modules and permissions", () => {
		const prevNavCount = moduleNavItems.length;
		const prevRouteCount = moduleRoutes.length;

		registerModuleExtension({
			module: "sample",
			navItems: [
				{
					id: "sample-list",
					module: "sample",
					label: "Sample",
					to: "/sample",
					icon: "repo",
					permission: "sample.read",
				},
			],
			routes: [
				{
					id: "sample-list-route",
					module: "sample",
					match: (pathname) => (pathname === "/sample" ? {} : null),
					render: () => <div>Repos</div>,
				},
			],
		});

		const metaOff: Meta = {
			name: "Issues",
			modules: [],
			signIn: ["local"],
		};
		const metaOn: Meta = {
			name: "Issues",
			modules: ["sample"],
			signIn: ["local"],
		};
		const memberWithAccess: Me = {
			id: "jane",
			name: "Jane",
			email: "jane@acme.test",
			avatarUrl: null,
			role: "member",
			disabled: false,
			via: "web",
			permissions: ["issues.read", "sample.read"],
		};
		const memberWithoutAccess: Me = {
			...memberWithAccess,
			permissions: ["issues.read"],
		};

		try {
			expect(isModuleEnabled(metaOff, "sample")).toBe(false);
			expect(isModuleEnabled(metaOn, "sample")).toBe(true);
			expect(getEnabledModuleNavItems(metaOff, memberWithAccess)).toEqual(
				[],
			);
			expect(
				getEnabledModuleNavItems(metaOn, memberWithoutAccess),
			).toEqual([]);
			expect(
				getEnabledModuleNavItems(metaOn, memberWithAccess).map(
					(item) => item.to,
				),
			).toContain("/sample");
			expect(matchEnabledModuleRoute(metaOff, "/sample", "")).toBeNull();
			expect(
				matchEnabledModuleRoute(metaOn, "/sample", "")?.route.id,
			).toBe("sample-list-route");
		} finally {
			moduleNavItems.length = prevNavCount;
			moduleRoutes.length = prevRouteCount;
		}
	});
});

describe("React hooks & store integration", () => {
	test("useTeamStoreController reads synced data and reflects optimistic edits", async () => {
		const controller = openTeamStore("WEB", {
			source: mockSource(
				makePull([
					makeIssue(1, { title: "Ship React UI", agentReady: true }),
					makeIssue(2, {
						stateId: "active",
						title: "Wire sync store",
					}),
					makeIssue(3, {
						stateId: "active",
						title: "Exceed WIP limit",
					}),
				]),
			),
			persister: memoryPersister(),
		});

		try {
			await controller.loaded;

			function Summary() {
				const data = useTeamStoreController(controller);
				return (
					<div>
						<span>{data.store.team?.name}</span>
						<span>{data.status}</span>
						<span>{data.store.openIds.length}</span>
						<span>{data.store.byId["issue-1"]?.title}</span>
					</div>
				);
			}

			const initialHtml = renderToStaticMarkup(<Summary />);
			expect(initialHtml).toContain("Web");
			expect(initialHtml).toContain("live");
			expect(initialHtml).toContain("Ship React UI");

			await controller.edit(
				"issue-1",
				{ title: "Optimistic title" },
				async () => ({ version: 4 }),
			);
			const optimisticHtml = renderToStaticMarkup(<Summary />);
			expect(optimisticHtml).toContain("Optimistic title");
		} finally {
			controller.close();
		}
	});

	test("useMutation and createMetaStore expose reactive snapshots", async () => {
		const mutation = createMutationController();
		function StatusView() {
			const state = useMutation(mutation);
			return (
				<div>
					{state.pending ? "busy" : "idle"}|{state.error || "ok"}
				</div>
			);
		}
		expect(renderToStaticMarkup(<StatusView />)).toContain("idle|ok");

		await mutation.run({ op: "fail" }, async () => {
			throw new Error("Boom");
		});
		expect(renderToStaticMarkup(<StatusView />)).toContain("idle|Boom");

		const metaStore = createMetaStore(async () => ({
			data: { name: "Acme", modules: ["git"], signIn: ["local"] },
			error: null,
		}));
		const loaded = await metaStore.load();
		expect(loaded?.modules).toEqual(["git"]);
		expect(metaStore.getSnapshot().loaded).toBe(true);
	});
});

describe("workspace component rendering", () => {
	test("renders list, table, board (with WIP limits), schedule, labels, properties and glyphs", async () => {
		const controller = openTeamStore("WEB", {
			source: mockSource(
				makePull([
					makeIssue(1, {
						title: "Alpha issue",
						agentReady: true,
						lease: {
							holderId: "jane",
							label: "Coding Agent",
							expiresAt: "2026-06-15T13:00:00Z",
						},
					}),
					makeIssue(2, {
						stateId: "active",
						title: "Beta issue",
						priority: 1,
					}),
					makeIssue(3, {
						stateId: "active",
						title: "Gamma issue",
					}),
				]),
			),
			persister: memoryPersister(),
		});

		try {
			await controller.loaded;
			const { store } = controller.getSnapshot();
			const listGroups = issueGroups(store, defaults, "jane");
			const boardGroups = issueGroups(
				store,
				{ ...defaults, layout: "board" },
				"jane",
			);

			const listHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/WEB">
					<TeamTabs team="WEB" />
					<IssueList
						team="WEB"
						store={store}
						groups={listGroups}
						layout="list"
					/>
				</RouterProvider>,
			);
			expect(listHtml).toContain("WEB-1");
			expect(listHtml).toContain("Alpha issue");
			expect(listHtml).toContain("Agent-ready");
			expect(listHtml).toContain("Coding Agent");

			const boardHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/WEB">
					<IssueList
						team="WEB"
						store={store}
						groups={boardGroups}
						layout="board"
						onMoveState={() => {}}
					/>
				</RouterProvider>,
			);
			expect(boardHtml).toContain("board-wip-over");
			expect(boardHtml).toContain("2 / 1");
			expect(boardHtml).toContain('aria-label="Change state for WEB-2"');

			const calendarHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/WEB">
					<Schedule
						team="WEB"
						store={store}
						groups={listGroups}
						view={{ ...defaults, layout: "calendar" }}
						change={() => {}}
					/>
				</RouterProvider>,
			);
			expect(calendarHtml).toContain("calendar");
			expect(calendarHtml).toContain("Due date");

			const timelineHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/WEB">
					<Schedule
						team="WEB"
						store={store}
						groups={listGroups}
						view={{ ...defaults, layout: "timeline" }}
						change={() => {}}
					/>
				</RouterProvider>,
			);
			expect(timelineHtml).toContain("timeline-head");
			expect(timelineHtml).toContain("WEB-1");

			const labelsHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/WEB/labels">
					<Labels
						team="WEB"
						store={store}
						pull={async () => {}}
						writable
						filter={() => {}}
					/>
				</RouterProvider>,
			);
			expect(labelsHtml).toContain("Bug");
			expect(labelsHtml).toContain("3 open");

			const propsHtml = renderToStaticMarkup(
				<RouterProvider initialUrl="/issue/WEB-1">
					<Properties
						row={store.byId["issue-1"]!}
						store={store}
						owner="jane"
						disabled={false}
						parent={{ key: "WEB-10", title: "Parent epic" }}
						change={() => {}}
					/>
				</RouterProvider>,
			);
			expect(propsHtml).toContain("Claimed by");
			expect(propsHtml).toContain("Coding Agent");
			expect(propsHtml).toContain("WEB-10");

			const glyphHtml = renderToStaticMarkup(
				<>
					<StateGlyph category="review" name="Review" />
					<PriorityGlyph priority={1} />
				</>,
			);
			expect(glyphHtml).toContain("glyph review");
			expect(glyphHtml).toContain("glyph urgent");
		} finally {
			controller.close();
		}
	});
});
