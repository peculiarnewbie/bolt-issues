import type {
	RefStatus,
	SyncedIssue,
	SyncedLabel,
	SyncedState,
	TeamPull,
} from "@bolt-issues/core/wire";

export type TeamMeta = {
	team: { key: string; name: string };
	states: SyncedState[];
	labels: SyncedLabel[];
};

/**
 * The cache's plain copy of a team: what IndexedDB holds and what the
 * Solid store mirrors. Open issues are every open issue; closed ones are
 * the ones this browser has seen, up to `CLOSED_LIMIT`.
 */
export type CacheState = {
	version: number | null;
	meta: TeamMeta | null;
	issues: Map<string, SyncedIssue>;
	refs: Map<string, RefStatus>;
};

/** What one pull changed, for the store and for IndexedDB. */
export type Change = {
	version: number;
	snapshot: boolean;
	meta: TeamMeta | null;
	put: SyncedIssue[];
	remove: string[];
	refs: RefStatus[];
};

export const CLOSED_LIMIT = 2000;

export const emptyState = (): CacheState => ({
	version: null,
	meta: null,
	issues: new Map(),
	refs: new Map(),
});

/** Equal as JSON values: rows hold only strings, numbers, arrays, objects. */
export const same = (a: unknown, b: unknown): boolean =>
	a === b ||
	(typeof a === "object" &&
		typeof b === "object" &&
		a !== null &&
		b !== null &&
		JSON.stringify(a) === JSON.stringify(b));

/**
 * Applies a pull to the plain state and says what changed. `held(id, at)`
 * is true while an optimistic edit to that issue is newer than the pull,
 * so the pull mustn't overwrite it.
 *
 * A snapshot replaces everything: closed issues seen before it may be
 * stale (the gap could hide edits and deletions), so they go too.
 */
export function applyPull(
	state: CacheState,
	pull: TeamPull,
	held: (id: string, version: number) => boolean,
): Change {
	if (pull.nextAfter !== undefined)
		throw new Error("Combine all snapshot pages before applying a pull.");
	const meta: TeamMeta = {
		team: pull.team,
		states: pull.states,
		labels: pull.labels,
	};
	const metaChanged = !same(state.meta, meta);
	state.meta = meta;
	state.version = pull.version;
	const put: SyncedIssue[] = [];
	const remove: string[] = [];

	if (pull.mode === "snapshot") {
		const incoming = new Map(pull.issues.map((row) => [row.id, row]));
		for (const [id, row] of state.issues) {
			if (held(id, pull.version)) incoming.set(id, row);
			else if (!incoming.has(id)) remove.push(id);
		}
		for (const [id, row] of incoming) {
			if (!same(state.issues.get(id), row)) put.push(row);
		}
		state.issues = incoming;
	} else {
		for (const row of pull.issues) {
			if (held(row.id, pull.version)) continue;
			if (same(state.issues.get(row.id), row)) continue;
			state.issues.set(row.id, row);
			put.push(row);
		}
		for (const id of pull.deletes) {
			if (held(id, pull.version) || !state.issues.delete(id)) continue;
			remove.push(id);
		}
		remove.push(...evictClosed(state));
	}

	const refs = pull.refs.filter((ref) => !same(state.refs.get(ref.ref), ref));
	for (const ref of refs) state.refs.set(ref.ref, ref);
	return {
		version: pull.version,
		snapshot: pull.mode === "snapshot",
		meta: metaChanged ? meta : null,
		put,
		remove,
		refs,
	};
}

/** Drops the least recently updated closed issues past the limit. */
function evictClosed(state: CacheState): string[] {
	const closed = [...state.issues.values()].filter((row) => row.closedAt);
	const over = closed.length - CLOSED_LIMIT;
	if (over <= 0) return [];
	const drop = closed
		.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1))
		.slice(0, over)
		.map((row) => row.id);
	for (const id of drop) state.issues.delete(id);
	return drop;
}
