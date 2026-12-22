import { describe, expect, test } from "bun:test";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import {
	formatIssueDateRange,
	formatMonthHeading,
	formatShortUtcDay,
	formatWeekday,
	isDayInWeek,
	monthWindow,
	today,
	validDay,
	visibleSpan,
	weekStarts,
} from "../src/dates";
import type { TeamStore } from "../src/store";
import {
	activeFilterCount,
	createViewMemory,
	defaults,
	findActiveSavedView,
	flattenGroupRows,
	formatEventText,
	groupBy,
	groupIssuesByDay,
	isSameView,
	issueGroups,
	openLabelCounts,
	parseCriteriaText,
	parseSaved,
	type View,
} from "../src/views";

const now = "2026-01-01T12:00:00Z";
function row(number: number, values: Partial<SyncedIssue> = {}): SyncedIssue {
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
			id: "done",
			name: "Done",
			category: "done",
			position: 2,
			wipLimit: null,
		},
	],
	labels: [],
	refs: {},
	byNumber: {},
	closedIds: ["4"],
	openIds: ["1", "2", "3"],
	byId: {
		1: row(1, {
			title: "Beta",
			agentReady: true,
			assigneeId: "jane",
			labelIds: ["bug", "ui"],
			dueDate: "2026-02-10",
		}),
		2: row(2, {
			title: "Alpha",
			priority: 1,
			labelIds: ["bug"],
			startDate: "2026-02-02",
			dueDate: "2026-02-05",
		}),
		3: row(3, {
			title: "Gamma",
			stateId: "active",
			priority: 2,
			assigneeId: "jane",
		}),
		4: row(4, { stateId: "done", closedAt: now, labelIds: ["bug"] }),
	},
};

describe("views helpers", () => {
	test("groupBy, filtering, sorting and flattening", () => {
		expect(groupBy({ ...defaults, layout: "board", group: "none" })).toBe(
			"state",
		);
		expect(
			groupBy({ ...defaults, layout: "calendar", group: "priority" }),
		).toBe("none");

		const groups = issueGroups(
			store,
			{ ...defaults, order: "title" },
			"jane",
		);
		expect(groups.map((g) => g.key)).toEqual(["todo", "active"]);
		expect(groups[0]?.ids).toEqual(["2", "1"]);
		expect(flattenGroupRows(groups)).toEqual([
			"group:todo",
			"2",
			"1",
			"group:active",
			"3",
		]);

		const ungrouped = issueGroups(
			store,
			{ ...defaults, group: "none" },
			"jane",
		);
		expect(flattenGroupRows(ungrouped)).toEqual(["2", "3", "1"]);
	});

	test("saved views, filter counts, label counts, day buckets and event formatting", () => {
		const mine: View = { ...defaults, scope: "mine", label: "bug" };
		const savedViews = parseSaved([
			{ name: "My bugs", view: mine },
			{ name: "", view: mine },
		]);
		expect(savedViews).toHaveLength(1);
		expect(isSameView(mine, savedViews[0]!.view)).toBe(true);
		expect(findActiveSavedView(savedViews, mine)?.name).toBe("My bugs");
		expect(activeFilterCount(mine)).toBe(1);

		const counts = openLabelCounts(store);
		expect(counts.get("bug")).toBe(2);
		expect(counts.get("ui")).toBe(1);

		const groups = issueGroups(
			store,
			{ ...defaults, group: "none" },
			"jane",
		);
		const byDay = groupIssuesByDay(store, groups, "dueDate");
		expect(byDay.get("2026-02-05")).toEqual(["2"]);
		expect(byDay.get("2026-02-10")).toEqual(["1"]);
		expect(byDay.get("")).toEqual(["3"]);

		expect(
			formatEventText({
				kind: "updated",
				detail: { stateId: "active", dueDate: "2026-02-10" },
			}),
		).toBe("changed state, due date");
		expect(formatEventText({ kind: "claimed", detail: {} })).toBe(
			"claimed this issue",
		);
		expect(parseCriteriaText("- [ ] First\n* Second\n\nThird")).toEqual([
			"First",
			"Second",
			"Third",
		]);

		const memory = createViewMemory();
		expect(memory.get("u:WEB")).toEqual(defaults);
		memory.update("u:WEB", { query: "bug" });
		expect(memory.get("u:WEB").query).toBe("bug");
	});
});

describe("date helpers", () => {
	test("monthWindow, weekStarts, isDayInWeek and formatting", () => {
		expect(today(new Date(2026, 11, 20, 12, 0))).toBe("2026-12-20");
		expect(validDay("2026-02-29")).toBeNull();
		expect(validDay("2024-02-29")).toBe("2024-02-29");

		const win = monthWindow("2026-02-10", 0);
		const starts = weekStarts(win.days);
		expect(starts).toHaveLength(win.weeks);
		expect(isDayInWeek("2026-02-10", starts[2]!, win.days)).toBe(true);
		expect(isDayInWeek("2026-02-10", starts[0]!, win.days)).toBe(false);

		expect(
			visibleSpan(
				{ startDate: "2026-02-02", dueDate: "2026-02-05" },
				win.days,
			),
		).toEqual({ start: 7, length: 4 });
		expect(formatMonthHeading("2026-02")).toContain("2026");
		expect(formatShortUtcDay("2026-02-05")).toContain("5");
		expect(formatWeekday("2026-02-02").length).toBeGreaterThan(0);
		expect(
			formatIssueDateRange({
				startDate: "2026-02-02",
				dueDate: "2026-02-05",
			}),
		).toContain("–");
		expect(formatIssueDateRange({ startDate: null, dueDate: null })).toBe(
			"Unscheduled",
		);
	});
});
