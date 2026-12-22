import { createSignal, createStore, type Accessor } from "solid-js";
import type { RefStatus, SyncedIssue } from "@bolt-issues/core/wire";
import { same, type CacheState, type Change } from "./apply";
import type { IssueEdit } from "./cache";
import type { Persister } from "./persist";
import type { LiveStatus, SyncSource } from "./source";
import { openTeamStore, type StoreEvent, type TeamStore } from "./store";

export type { IssueEdit } from "./cache";
export type { TeamStore } from "./store";

type Draft = {
	-readonly [K in keyof TeamStore]: K extends "byId"
		? Record<string, SyncedIssue | undefined>
		: K extends "byNumber"
			? Record<number, string | undefined>
			: K extends "refs"
				? Record<string, RefStatus | undefined>
				: TeamStore[K] extends readonly (infer T)[]
					? T[]
					: TeamStore[K];
};

export type TeamCache = {
	readonly team: string;
	readonly store: TeamStore;
	/** Resolves once there's something to show: the saved copy or a pull. */
	readonly loaded: Promise<void>;
	readonly status: Accessor<LiveStatus>;
	/** True once this session has pulled from the server. */
	readonly synced: Accessor<boolean>;
	readonly error: Accessor<string | null>;
	version(): number | null;
	pull(): Promise<void>;
	/**
	 * Shows `edit` at once, sends it, and keeps it until a pull reaches the
	 * version the write returns. If the write fails, the fields go back.
	 */
	edit<T extends { version: number }>(
		id: string,
		edit: IssueEdit,
		send: () => Promise<T>,
	): Promise<T>;
	close(): void;
};

export function openTeamCache(
	team: string,
	{ source, persister }: { source: SyncSource; persister: Persister },
): TeamCache {
	const [status, setStatus] = createSignal<LiveStatus>("connecting");
	const [synced, setSynced] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [store, setStore] = createStore<Draft>({
		team: null,
		states: [],
		labels: [],
		byId: {},
		byNumber: {},
		openIds: [],
		closedIds: [],
		refs: {},
	});

	const show = (
		change: Pick<Change, "meta" | "put" | "remove" | "refs">,
		state: CacheState,
		visible: (id: string) => SyncedIssue | undefined,
	) =>
		setStore((draft) => {
			if (change.meta) {
				if (!same(draft.team, change.meta.team))
					draft.team = change.meta.team;
				if (!same(draft.states, change.meta.states)) {
					draft.states = change.meta.states;
				}
				if (!same(draft.labels, change.meta.labels)) {
					draft.labels = change.meta.labels;
				}
			}
			for (const { id } of change.put) {
				const row = visible(id);
				if (row) patchRow(draft, row);
			}
			for (const id of change.remove) {
				const old = draft.byId[id];
				if (old && draft.byNumber[old.number] === id) {
					delete draft.byNumber[old.number];
				}
				delete draft.byId[id];
			}
			for (const ref of change.refs) draft.refs[ref.ref] = ref;
			const open: string[] = [];
			const closedIds: string[] = [];
			for (const row of state.issues.values()) {
				(row.closedAt ? closedIds : open).push(row.id);
			}
			if (!same(draft.openIds, open)) draft.openIds = open;
			if (!same(draft.closedIds, closedIds)) draft.closedIds = closedIds;
		});

	const onEvent = (event: StoreEvent) => {
		switch (event.type) {
			case "change":
				show(event.change, event.state, event.visible);
				break;
			case "row":
				setStore((draft) => patchRow(draft, event.row));
				break;
			case "status":
				setStatus(event.status);
				break;
			case "synced":
				setSynced(event.synced);
				break;
			case "error":
				setError(event.error);
				break;
		}
	};

	const core = openTeamStore(team, { source, persister, onEvent });

	return {
		team,
		store,
		loaded: core.loaded,
		status,
		synced,
		error,
		version: core.version,
		pull: core.pull,
		edit: core.edit,
		close: core.close,
	};
}

/** Copies only the fields that differ, so unchanged cells don't re-render. */
function patchRow(draft: Draft, row: SyncedIssue) {
	const existing = draft.byId[row.id];
	if (!existing) {
		draft.byId[row.id] = structuredClone(row);
		draft.byNumber[row.number] = row.id;
		return;
	}
	const target = existing as Record<string, unknown>;
	for (const [key, value] of Object.entries(row)) {
		if (!same(target[key], value)) {
			target[key] =
				typeof value === "object" && value !== null
					? structuredClone(value)
					: value;
		}
	}
	draft.byNumber[row.number] = row.id;
}
