import type { SyncedIssue, SyncedState } from "@bolt-issues/core/wire";
import { today, validDay } from "./dates";
import type { TeamStore } from "./store";

export const PRIORITY = [
	"No priority",
	"Urgent",
	"High",
	"Medium",
	"Low",
] as const;

export const layouts = [
	"list",
	"table",
	"board",
	"timeline",
	"calendar",
] as const;

export const VIEW_SCOPES = [
	["open", "All issues"],
	["mine", "Assigned to me"],
	["ready", "Agent-ready"],
] as const;

export type ViewLayout = (typeof layouts)[number];
export type ViewPlaceBy = "dueDate" | "startDate" | "createdAt";
export type ViewOrder = "priority" | "updated" | "created" | "title";
export type ViewGroup = "state" | "priority" | "none";
export type ViewScope = "open" | "mine" | "ready";

export type View = {
	layout: ViewLayout;
	placeBy: ViewPlaceBy;
	order: ViewOrder;
	group: ViewGroup;
	scope: ViewScope;
	query: string;
	state: string;
	priority: string;
	label: string;
};

export const defaults: View = {
	layout: "list",
	placeBy: "dueDate",
	order: "priority",
	group: "state",
	scope: "open",
	query: "",
	state: "",
	priority: "",
	label: "",
};

export type SavedView = { name: string; view: View };

/** Personal views also travel through the API. Only accept known options. */
export function parseSaved(value: unknown): SavedView[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => {
		const v = item?.view;
		if (
			typeof item?.name !== "string" ||
			!item.name.trim() ||
			!v ||
			!layouts.includes(v.layout) ||
			!["priority", "updated", "created", "title"].includes(v.order) ||
			!["state", "priority", "none"].includes(v.group) ||
			!["open", "mine", "ready"].includes(v.scope) ||
			![v.query, v.state, v.priority, v.label].every(
				(x) => typeof x === "string",
			)
		) {
			return [];
		}
		if (
			v.placeBy !== undefined &&
			!["dueDate", "startDate", "createdAt"].includes(v.placeBy)
		) {
			return [];
		}
		return [{ name: item.name, view: { ...defaults, ...v } }];
	});
}

export function groupBy(view: View): ViewGroup {
	return view.layout === "board"
		? "state"
		: view.layout === "calendar"
			? "none"
			: view.group;
}

export type Group = {
	key: string;
	name: string;
	ids: string[];
	state?: SyncedState;
	priority?: number;
};

/** A projection of stable IDs. Read the row fields from the store at paint time. */
export function issueGroups(
	store: TeamStore,
	view: View,
	owner: string,
): Group[] {
	const groups = new Map<string, Group>();
	const grouping = groupBy(view);
	if (grouping === "state") {
		for (const state of store.states) {
			if (
				state.category === "done" ||
				state.category === "canceled" ||
				(view.state && view.state !== state.id)
			) {
				continue;
			}
			groups.set(state.id, {
				key: state.id,
				name: state.name,
				state,
				ids: [],
			});
		}
	} else if (grouping === "priority") {
		for (const priority of [1, 2, 3, 4, 0]) {
			groups.set(String(priority), {
				key: String(priority),
				name: PRIORITY[priority]!,
				priority,
				ids: [],
			});
		}
	} else {
		groups.set("all", { key: "all", name: "All issues", ids: [] });
	}
	const q = view.query.trim().toLowerCase();
	for (const id of store.openIds) {
		const row = store.byId[id];
		if (
			!row ||
			row.closedAt ||
			(view.scope === "mine" && row.assigneeId !== owner) ||
			(view.scope === "ready" && !row.agentReady) ||
			(view.state && row.stateId !== view.state) ||
			(view.priority && String(row.priority) !== view.priority) ||
			(view.label && !row.labelIds.includes(view.label)) ||
			(q &&
				!(store.team?.key + "-" + row.number + " " + row.title)
					.toLowerCase()
					.includes(q))
		) {
			continue;
		}
		groups
			.get(
				grouping === "state"
					? row.stateId
					: grouping === "priority"
						? String(row.priority)
						: "all",
			)
			?.ids.push(id);
	}
	function compare(a: SyncedIssue, b: SyncedIssue) {
		switch (view.order) {
			case "title":
				return a.title.localeCompare(b.title);
			case "created":
				return b.number - a.number;
			case "priority": {
				const diff = (a.priority || 5) - (b.priority || 5);
				if (diff) return diff;
			}
		}
		return b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number;
	}
	for (const g of groups.values()) {
		g.ids.sort((a, b) => compare(store.byId[a]!, store.byId[b]!));
	}
	return [...groups.values()].filter(
		(g) => g.ids.length || view.layout === "board",
	);
}

export function isSameView(a: View, b: View): boolean {
	return (Object.keys(defaults) as (keyof View)[]).every(
		(key) => a[key] === b[key],
	);
}

export function findActiveSavedView(
	views: readonly SavedView[],
	current: View,
): SavedView | undefined {
	return views.find((item) => isSameView(item.view, current));
}

export function activeFilterCount(view: View): number {
	return [view.state, view.priority, view.label].filter(Boolean).length;
}

/** Flattens grouped issue IDs into a single virtualizable row list. */
export function flattenGroupRows(groups: readonly Group[]): string[] {
	return groups.flatMap((group) =>
		group.key === "all" ? group.ids : ["group:" + group.key, ...group.ids],
	);
}

/** Counts open issues per label ID. */
export function openLabelCounts(store: TeamStore): Map<string, number> {
	const result = new Map<string, number>();
	for (const id of store.openIds) {
		for (const label of store.byId[id]?.labelIds ?? []) {
			result.set(label, (result.get(label) ?? 0) + 1);
		}
	}
	return result;
}

/** Buckets grouped issue IDs by YYYY-MM-DD day (or "" when unscheduled). */
export function groupIssuesByDay(
	store: TeamStore,
	groups: readonly Group[],
	placeBy: ViewPlaceBy,
): Map<string, string[]> {
	const map = new Map<string, string[]>();
	for (const group of groups) {
		for (const id of group.ids) {
			const value = store.byId[id]?.[placeBy];
			const day =
				(value && placeBy === "createdAt"
					? today(new Date(value))
					: validDay(value)) ?? "";
			const items = map.get(day);
			if (items) items.push(id);
			else map.set(day, [id]);
		}
	}
	return map;
}

const EVENT_ACTIONS: Record<string, string> = {
	created: "created this issue",
	commented: "commented",
	criterion_added: "added a criterion",
	criterion_checked: "checked a criterion",
	criterion_unchecked: "unchecked a criterion",
	claimed: "claimed this issue",
	released: "released this issue",
};

const FIELD_LABELS: Record<string, string> = {
	stateId: "state",
	assigneeId: "assignee",
	agentReady: "agent readiness",
	labelIds: "labels",
	startDate: "start date",
	dueDate: "due date",
	body: "description",
};

/** Human-readable description of an issue history event. */
export function formatEventText(event: {
	kind: string;
	detail: Record<string, unknown>;
}): string {
	if (event.kind === "updated") {
		return (
			"changed " +
			Object.keys(event.detail)
				.map((key) => FIELD_LABELS[key] ?? key)
				.join(", ")
		);
	}
	return EVENT_ACTIONS[event.kind] ?? event.kind.replaceAll("_", " ");
}

/** Parses newline-separated acceptance criteria (stripping markdown bullets). */
export function parseCriteriaText(text: string): string[] {
	return text
		.trim()
		.split("\n")
		.map((line) => line.replace(/^[-*]\s*(\[ \]\s*)?/, "").trim())
		.filter(Boolean);
}

/** In-memory per-team view cache so navigating back restores filters without a request. */
export function createViewMemory(initial: View = defaults) {
	const recent = new Map<string, View>();
	return {
		get(key: string): View {
			return recent.get(key) ?? initial;
		},
		set(key: string, view: View): View {
			recent.set(key, view);
			return view;
		},
		update(key: string, patch: Partial<View>): View {
			const next = { ...(recent.get(key) ?? initial), ...patch };
			recent.set(key, next);
			return next;
		},
		clear() {
			recent.clear();
		},
	};
}
