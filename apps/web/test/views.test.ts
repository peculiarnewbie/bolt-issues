import { describe, expect, test } from "bun:test";
import type { TeamStore } from "@bolt-issues/client/store";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { monthWindow, today, visibleSpan } from "@bolt-issues/client/dates";
import {
	defaults,
	issueGroups,
	parseSaved,
	type View,
} from "@bolt-issues/client/views";

const now = "2026-01-01T12:00:00Z";
function row(number: number, values: Partial<SyncedIssue>): SyncedIssue {
	return {
		id: String(number),
		number,
		title: "Draft",
		priority: 0,
		stateId: "todo",
		creatorId: "jane",
		assigneeId: null,
		labelIds: [],
		links: [],
		lease: null,
		agentReady: false,
		parentId: null,
		projectId: null,
		position: null,
		createdAt: now,
		updatedAt: now,
		stateChangedAt: now,
		startDate: null,
		dueDate: null,
		closedAt: null,
		subIssues: { total: 0, done: 0 },
		version: 1,
		...values,
	};
}
const store: TeamStore = {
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
			name: "Active",
			category: "started",
			position: 1,
			wipLimit: null,
		},
		{
			id: "review",
			name: "Review",
			category: "review",
			position: 2,
			wipLimit: null,
		},
		{
			id: "done",
			name: "Done",
			category: "done",
			position: 3,
			wipLimit: null,
		},
	],
	labels: [],
	refs: {},
	byNumber: {},
	closedIds: ["5"],
	openIds: ["1", "2", "3", "4"],
	byId: {
		1: row(1, { agentReady: true, assigneeId: "jane", labelIds: ["bug"] }),
		2: row(2, { priority: 1, assigneeId: "alex", title: "Fix layout" }),
		3: row(3, { priority: 1, agentReady: true }),
		4: row(4, { stateId: "active", priority: 2, assigneeId: "jane" }),
		5: row(5, { stateId: "done", closedAt: now }),
	},
};
const groups = (patch: Partial<View>) =>
	issueGroups(store, { ...defaults, ...patch }, "jane");
const ids = (patch: Partial<View>) => groups(patch).flatMap((g) => g.ids);

describe("team views", () => {
	test("priority ties favor newer keys and unprioritized work comes last", () => {
		expect(ids({})).toEqual(["3", "2", "1", "4"]);
		expect(ids({ group: "none" })).toEqual(["3", "2", "4", "1"]);
		expect(groups({ group: "priority" }).map((g) => g.name)).toEqual([
			"Urgent",
			"High",
			"No priority",
		]);
		expect(store.openIds).toEqual(["1", "2", "3", "4"]);
	});
	test("boards keep empty open columns, and calendar flattens the same filters", () => {
		expect(
			groups({ layout: "board", group: "none" }).map((g) => g.key),
		).toEqual(["todo", "active", "review"]);
		expect(groups({ layout: "board", state: "review" })[0]?.ids).toEqual(
			[],
		);
		expect(
			groups({ layout: "calendar", scope: "mine" }).map((g) => g.ids),
		).toEqual([["4", "1"]]);
	});
	test("quick filters combine with title, key, state, label and priority", () => {
		expect(ids({ query: "  LAYout " })).toEqual(["2"]);
		expect(
			ids({
				query: "web-1",
				scope: "ready",
				label: "bug",
				priority: "0",
				state: "todo",
			}),
		).toEqual(["1"]);
		expect(ids({ scope: "mine", priority: "1" })).toEqual([]);
		expect(ids({ scope: "ready" })).toEqual(["3", "1"]);
		expect(ids({ group: "none", order: "created" })).toEqual([
			"4",
			"3",
			"2",
			"1",
		]);
	});
	test("malformed saved settings do not break another client's views", () => {
		const valid = { name: "Mine", view: { ...defaults, scope: "mine" } };
		expect(
			parseSaved([
				null,
				{},
				valid,
				{ ...valid, view: { ...defaults, layout: "other" } },
				{ ...valid, view: { ...defaults, query: 4 } },
			]),
		).toEqual([valid]);
	});
});

describe("calendar and timeline days", () => {
	test("local today and whole Monday weeks survive leap days and year boundaries", () => {
		expect(today(new Date(2024, 1, 29, 23, 59))).toBe("2024-02-29");
		const feb = monthWindow("2024-01-31", 1);
		expect(feb.days[0]).toBe("2024-01-29");
		expect(feb.days.at(-1)).toBe("2024-03-03");
		expect(feb.days).toContain("2024-02-29");
		expect(monthWindow("2025-01-01", -1).month).toBe("2024-12");
		expect(monthWindow("2026-08-01", 0).weeks).toBe(6);
	});
	test("inclusive ranges clip at both ends and single dates occupy one day", () => {
		const days = monthWindow("2024-02-10", 0).days;
		const span = (startDate: string | null, dueDate: string | null) =>
			visibleSpan({ startDate, dueDate }, days);
		expect(span("2024-01-01", "2024-04-01")).toEqual({
			start: 0,
			length: days.length,
		});
		expect(span(null, "2024-02-01")).toEqual({ start: 3, length: 1 });
		expect(span("2024-03-02", null)).toEqual({ start: 33, length: 1 });
		expect(span(null, null)).toBeNull();
		expect(span(null, "2024-02-31")).toBeNull();
		expect(span("2024-03-10", "2024-04-01")).toBeNull();
		expect(span("2024-02-15", "2024-02-01")).toBeNull();
	});
});
