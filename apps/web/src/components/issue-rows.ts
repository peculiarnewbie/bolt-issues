import type { TeamStore } from "@bolt-issues/client";
import type { SyncedIssue, SyncedState } from "@bolt-issues/core/wire";
export const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"];
export const layouts = [
	"list",
	"table",
	"board",
	"timeline",
	"calendar",
] as const;
export type View = {
	layout: (typeof layouts)[number];
	placeBy: "dueDate" | "startDate" | "createdAt";
	order: "priority" | "updated" | "created" | "title";
	group: "state" | "priority" | "none";
	scope: "open" | "mine" | "ready";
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
		)
			return [];
		if (
			v.placeBy !== undefined &&
			!["dueDate", "startDate", "createdAt"].includes(v.placeBy)
		)
			return [];
		return [{ name: item.name, view: { ...defaults, ...v } }];
	});
}

export function groupBy(view: View) {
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
export function issueGroups(store: TeamStore, view: View, owner: string) {
	const groups = new Map<string, Group>();
	const grouping = groupBy(view);
	if (grouping === "state") {
		for (const state of store.states) {
			if (
				state.category === "done" ||
				state.category === "canceled" ||
				(view.state && view.state !== state.id)
			)
				continue;
			groups.set(state.id, {
				key: state.id,
				name: state.name,
				state,
				ids: [],
			});
		}
	} else if (grouping === "priority") {
		for (const priority of [1, 2, 3, 4, 0])
			groups.set(String(priority), {
				key: String(priority),
				name: PRIORITY[priority]!,
				priority,
				ids: [],
			});
	} else groups.set("all", { key: "all", name: "All issues", ids: [] });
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
		)
			continue;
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
	for (const g of groups.values())
		g.ids.sort((a, b) => compare(store.byId[a]!, store.byId[b]!));
	return [...groups.values()].filter(
		(g) => g.ids.length || view.layout === "board",
	);
}
