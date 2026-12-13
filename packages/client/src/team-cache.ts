import { createSignal, createStore, type Accessor } from "solid-js";
import type {
	RefStatus,
	SyncedIssue,
	SyncedLabel,
	SyncedState,
} from "@bolt-issues/core/wire";
import { same, type Change } from "./apply";
import { createIssueCache, type IssueEdit } from "./cache";
import type { Persister } from "./persist";
import type { LiveStatus, SyncSource } from "./source";

/**
 * What pages read. Read fields directly in JSX (`store.byId[id].title`):
 * the store is patched field by field, so one edit re-renders one cell.
 */
export type TeamStore = {
	readonly team: { readonly key: string; readonly name: string } | null;
	readonly states: readonly SyncedState[];
	readonly labels: readonly SyncedLabel[];
	readonly byId: Readonly<Record<string, SyncedIssue | undefined>>;
	readonly byNumber: Readonly<Record<number, string | undefined>>;
	readonly openIds: readonly string[];
	readonly closedIds: readonly string[];
	readonly refs: Readonly<Record<string, RefStatus | undefined>>;
};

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

export type { IssueEdit } from "./cache";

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
	const cache = createIssueCache();
	const state = cache.confirmed;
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
	let closed = false;

	// Optimistic fields never affect list membership. An edit patches one
	// visible row without scanning the team or touching persisted data.
	function repaint(id: string) {
		const row = cache.visible(id);
		if (row && !closed) setStore((draft) => patchRow(draft, row));
	}

	const show = (change: Pick<Change, "meta" | "put" | "remove" | "refs">) =>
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
				const row = cache.visible(id);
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

	const loaded = (async () => {
		const saved = await persister.load();
		if (saved && !closed && state.version === null) {
			state.version = saved.needsSnapshot ? null : saved.version;
			state.meta = saved.meta;
			state.issues = new Map(saved.issues.map((row) => [row.id, row]));
			state.refs = new Map(saved.refs.map((ref) => [ref.ref, ref]));
			show({
				meta: saved.meta,
				put: saved.issues,
				remove: [],
				refs: saved.refs,
			});
			void pull();
			return;
		}
		await pull();
	})();

	let pulling: Promise<void> | null = null;
	let again = false;

	const pullOnce = async () => {
		const since = state.version;
		const pull = await source.pull(team, since);
		if (closed) return;
		if (pull.catchUp) again = true;
		const change = cache.apply(pull);
		show(change);
		setSynced(true);
		setError(null);
		const changed =
			change.snapshot ||
			change.meta !== null ||
			change.put.length + change.remove.length + change.refs.length > 0;
		if (changed || change.version !== since) {
			await persister.save(change, state);
		}
	};

	function pull(): Promise<void> {
		if (closed) return Promise.resolve();
		if (pulling) {
			again = true;
			return pulling;
		}
		pulling = (async () => {
			try {
				do {
					again = false;
					await pullOnce();
				} while (again && !closed);
			} catch (cause) {
				setError(
					cause instanceof Error ? cause.message : String(cause),
				);
			} finally {
				pulling = null;
			}
		})();
		return pulling;
	}

	const stopLive = source.live(team, {
		version: (version) => {
			if (state.version === null || version > state.version) void pull();
		},
		status: setStatus,
		opened: () => void pull(),
	});
	const onVisible = () => {
		if (document.visibilityState === "visible") void pull();
	};
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", onVisible);
	}

	return {
		team,
		store,
		loaded,
		status,
		synced,
		error,
		version: () => state.version,
		pull,
		async edit(id, edit, send) {
			const pending = cache.begin(id, edit);
			repaint(id);
			try {
				const result = await send();
				pending.confirm(result.version);
				return result;
			} catch (cause) {
				pending.reject();
				throw cause;
			} finally {
				repaint(id);
				void pull();
			}
		},
		close() {
			closed = true;
			stopLive();
			persister.close();
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVisible);
			}
		},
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
