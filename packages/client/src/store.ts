import type {
	RefStatus,
	SyncedIssue,
	SyncedLabel,
	SyncedState,
} from "@bolt-issues/core/wire";
import {
	CLOSED_LIMIT,
	applyPull,
	emptyState,
	same,
	type CacheState,
	type Change,
	type TeamMeta,
} from "./apply";
import { createIssueCache, type IssueEdit } from "./cache";
import {
	MAX_AGE_MS,
	indexedDbPersister,
	memoryPersister,
	type Persister,
	type Saved,
} from "./persist";
import {
	httpSource,
	type LiveHandlers,
	type LiveStatus,
	type SyncSource,
} from "./source";

export {
	CLOSED_LIMIT,
	MAX_AGE_MS,
	applyPull,
	createIssueCache,
	emptyState,
	httpSource,
	indexedDbPersister,
	memoryPersister,
	same,
};
export type {
	CacheState,
	Change,
	IssueEdit,
	LiveHandlers,
	LiveStatus,
	Persister,
	Saved,
	SyncSource,
	TeamMeta,
};

/**
 * Normalized, read-only view of a team's synced data. Shared by both the
 * Solid store adapter and framework-agnostic `getSnapshot()` consumers.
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

/**
 * Immutable snapshot returned by `getSnapshot()`, compatible directly with
 * React's `useSyncExternalStore(store.subscribe, store.getSnapshot)`.
 */
export type TeamSnapshot = {
	readonly team: string;
	readonly store: TeamStore;
	readonly status: LiveStatus;
	readonly synced: boolean;
	readonly error: string | null;
	readonly version: number | null;
};

/** Fine-grained change events for adapters that patch mutable reactive stores. */
export type StoreEvent =
	| {
			type: "change";
			change: Pick<Change, "meta" | "put" | "remove" | "refs">;
			state: CacheState;
			visible: (id: string) => SyncedIssue | undefined;
	  }
	| { type: "row"; row: SyncedIssue }
	| { type: "status"; status: LiveStatus }
	| { type: "synced"; synced: boolean }
	| { type: "error"; error: string | null };

export type TeamStoreController = {
	readonly team: string;
	/** Resolves once there's something to show: the saved copy or a pull. */
	readonly loaded: Promise<void>;
	/** Current immutable snapshot for `useSyncExternalStore` and direct reads. */
	getSnapshot(): TeamSnapshot;
	/** Subscribe to snapshot changes. Returns an unsubscribe function. */
	subscribe(listener: () => void): () => void;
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

export function emptyTeamStore(): TeamStore {
	return {
		team: null,
		states: [],
		labels: [],
		byId: {},
		byNumber: {},
		openIds: [],
		closedIds: [],
		refs: {},
	};
}

export function openTeamStore(
	team: string,
	{
		source,
		persister,
		onEvent,
	}: {
		source: SyncSource;
		persister: Persister;
		onEvent?: (event: StoreEvent) => void;
	},
): TeamStoreController {
	const cache = createIssueCache();
	const state = cache.confirmed;
	const listeners = new Set<() => void>();
	let closed = false;

	let snapshot: TeamSnapshot = {
		team,
		store: emptyTeamStore(),
		status: "connecting",
		synced: false,
		error: null,
		version: null,
	};

	const notify = () => {
		for (const listener of listeners) listener();
	};

	function commit(next: Partial<TeamSnapshot>) {
		const updated: TeamSnapshot = { ...snapshot, ...next };
		if (
			updated.store === snapshot.store &&
			updated.status === snapshot.status &&
			updated.synced === snapshot.synced &&
			updated.error === snapshot.error &&
			updated.version === snapshot.version
		) {
			return;
		}
		snapshot = updated;
		notify();
	}

	function nextStoreFromChange(
		prev: TeamStore,
		change: Pick<Change, "meta" | "put" | "remove" | "refs">,
	): TeamStore {
		let nextTeam = prev.team;
		let nextStates = prev.states;
		let nextLabels = prev.labels;
		let changed = false;

		if (change.meta) {
			if (!same(nextTeam, change.meta.team)) {
				nextTeam = change.meta.team;
				changed = true;
			}
			if (!same(nextStates, change.meta.states)) {
				nextStates = change.meta.states;
				changed = true;
			}
			if (!same(nextLabels, change.meta.labels)) {
				nextLabels = change.meta.labels;
				changed = true;
			}
		}

		let nextById: Record<string, SyncedIssue | undefined> | null = null;
		let nextByNumber: Record<number, string | undefined> | null = null;
		const ensureById = () => (nextById ??= { ...prev.byId });
		const ensureByNumber = () => (nextByNumber ??= { ...prev.byNumber });

		for (const { id } of change.put) {
			const row = cache.visible(id);
			if (!row) continue;
			const current = (nextById ?? prev.byId)[id];
			if (!same(current, row)) {
				ensureById()[id] = structuredClone(row);
				changed = true;
			}
			if ((nextByNumber ?? prev.byNumber)[row.number] !== id) {
				ensureByNumber()[row.number] = id;
				changed = true;
			}
		}

		for (const id of change.remove) {
			const old = (nextById ?? prev.byId)[id];
			if (old) {
				if ((nextByNumber ?? prev.byNumber)[old.number] === id) {
					delete ensureByNumber()[old.number];
				}
				delete ensureById()[id];
				changed = true;
			}
		}

		let nextRefs: Record<string, RefStatus | undefined> | null = null;
		for (const ref of change.refs) {
			if (!same((nextRefs ?? prev.refs)[ref.ref], ref)) {
				(nextRefs ??= { ...prev.refs })[ref.ref] = ref;
				changed = true;
			}
		}

		const open: string[] = [];
		const closedIds: string[] = [];
		for (const row of state.issues.values()) {
			(row.closedAt ? closedIds : open).push(row.id);
		}
		const nextOpen = same(prev.openIds, open) ? prev.openIds : open;
		const nextClosed = same(prev.closedIds, closedIds)
			? prev.closedIds
			: closedIds;
		if (nextOpen !== prev.openIds || nextClosed !== prev.closedIds) {
			changed = true;
		}

		if (!changed) return prev;
		return {
			team: nextTeam,
			states: nextStates,
			labels: nextLabels,
			byId: nextById ?? prev.byId,
			byNumber: nextByNumber ?? prev.byNumber,
			openIds: nextOpen,
			closedIds: nextClosed,
			refs: nextRefs ?? prev.refs,
		};
	}

	function applyChange(
		change: Pick<Change, "meta" | "put" | "remove" | "refs">,
		extra?: { synced?: boolean; error?: string | null },
	) {
		if (closed) return;
		const nextStore = nextStoreFromChange(snapshot.store, change);
		onEvent?.({
			type: "change",
			change,
			state,
			visible: cache.visible,
		});
		if (extra?.synced !== undefined && extra.synced !== snapshot.synced) {
			onEvent?.({ type: "synced", synced: extra.synced });
		}
		if (extra?.error !== undefined && extra.error !== snapshot.error) {
			onEvent?.({ type: "error", error: extra.error });
		}
		commit({
			store: nextStore,
			version: state.version,
			...(extra?.synced !== undefined && { synced: extra.synced }),
			...(extra?.error !== undefined && { error: extra.error }),
		});
	}

	// Optimistic fields never affect list membership. An edit patches one
	// visible row without scanning the team or touching persisted data.
	function repaint(id: string) {
		const row = cache.visible(id);
		if (!row || closed) return;
		onEvent?.({ type: "row", row });
		const prev = snapshot.store;
		const rowChanged = !same(prev.byId[id], row);
		const numberChanged = prev.byNumber[row.number] !== id;
		if (!rowChanged && !numberChanged) return;
		commit({
			store: {
				...prev,
				byId: rowChanged
					? { ...prev.byId, [id]: structuredClone(row) }
					: prev.byId,
				byNumber: numberChanged
					? { ...prev.byNumber, [row.number]: id }
					: prev.byNumber,
			},
		});
	}

	function setStatus(status: LiveStatus) {
		if (closed || snapshot.status === status) return;
		onEvent?.({ type: "status", status });
		commit({ status });
	}

	function setError(error: string | null) {
		if (closed || snapshot.error === error) return;
		onEvent?.({ type: "error", error });
		commit({ error });
	}

	const loaded = (async () => {
		const saved = await persister.load();
		if (saved && !closed && state.version === null) {
			state.version = saved.needsSnapshot ? null : saved.version;
			state.meta = saved.meta;
			state.issues = new Map(saved.issues.map((row) => [row.id, row]));
			state.refs = new Map(saved.refs.map((ref) => [ref.ref, ref]));
			applyChange({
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
		applyChange(change, { synced: true, error: null });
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
		loaded,
		getSnapshot: () => snapshot,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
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
			listeners.clear();
			stopLive();
			persister.close();
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVisible);
			}
		},
	};
}

/** Teams kept warm, sockets open, so switching back is instant. */
export const WARM_TEAMS = 4;

/** Deletes every IndexedDB cache belonging to `owner`. */
export async function deleteOwnerDatabases(owner: string): Promise<void> {
	if (typeof indexedDB === "undefined") return;
	const prefix = `bolt-issues:${owner}:`;
	const all = (await indexedDB.databases?.()) ?? [];
	await Promise.all(
		all
			.flatMap(({ name }) => (name?.startsWith(prefix) ? [name] : []))
			.map(
				(name) =>
					new Promise<void>((resolve) => {
						const request = indexedDB.deleteDatabase(name);
						request.onsuccess =
							request.onerror =
							request.onblocked =
								() => resolve();
					}),
			),
	);
}

/** LRU registry keeping up to `WARM_TEAMS` open per person. */
export function createTeamRegistry<T extends { close(): void }>(
	defaultOpen: (team: string, name: string) => T,
) {
	const entries = new Map<string, T>();

	function get(
		owner: string,
		team: string,
		open: (team: string, name: string) => T = defaultOpen,
	): T {
		const key = `${owner}:${team}`;
		let entry = entries.get(key);
		if (entry) {
			entries.delete(key);
		} else {
			entry = open(team, `bolt-issues:${owner}:${team}:v1`);
		}
		entries.set(key, entry);
		for (const [oldest, old] of entries) {
			if (entries.size <= WARM_TEAMS) break;
			old.close();
			entries.delete(oldest);
		}
		return entry;
	}

	function closeAll(): void {
		for (const entry of entries.values()) entry.close();
		entries.clear();
	}

	async function forget(owner: string): Promise<void> {
		closeAll();
		await deleteOwnerDatabases(owner);
	}

	return { get, closeAll, forget };
}

const stores = createTeamRegistry<TeamStoreController>((team, name) =>
	openTeamStore(team, {
		source: httpSource(),
		persister: indexedDbPersister(name),
	}),
);

/**
 * The shared framework-agnostic store for a team, opened on first use.
 * Works directly with React's `useSyncExternalStore`.
 */
export const teamStore = stores.get;

/** Closes every framework-agnostic team store. */
export const closeTeamStores = stores.closeAll;

/** Closes every store and deletes this person's IndexedDB copies. */
export const forgetTeamStores = stores.forget;
