import type { RefStatus, SyncedIssue } from "@bolt-issues/core/wire";
import type { CacheState, Change, TeamMeta } from "./apply";

export type Saved = {
	version: number;
	/** Older clients could save a truncated snapshot as current. */
	needsSnapshot?: boolean;
	meta: TeamMeta;
	issues: SyncedIssue[];
	refs: RefStatus[];
};

/**
 * Where a team's copy lives between visits. Iris has no durable client
 * cache, so this stays when Iris replaces the sync source.
 */
export interface Persister {
	load(): Promise<Saved | null>;
	/** Writes what a pull changed; a snapshot replaces everything. */
	save(change: Change, state: CacheState): Promise<void>;
	close(): void;
}

/** A copy older than this is thrown away rather than shown. */
export const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

type MetaRecord = {
	complete?: boolean;
	key: "team";
	version: number;
	meta: TeamMeta;
	savedAt: number;
};

/**
 * One IndexedDB database per person and team, with row-level writes. Any
 * IndexedDB failure (private mode, quota, a blocked upgrade) degrades to no
 * cache rather than an error: the network is always the fallback.
 */
export function indexedDbPersister(name: string): Persister {
	const opening = open(name);
	return {
		async load() {
			const db = await opening;
			if (!db) return null;
			const tx = db.transaction(["meta", "issues", "refs"], "readonly");
			const meta = request<MetaRecord | undefined>(
				tx.objectStore("meta").get("team"),
			);
			const issues = request<SyncedIssue[]>(
				tx.objectStore("issues").getAll(),
			);
			const refs = request<RefStatus[]>(tx.objectStore("refs").getAll());
			const [record, rows, refRows] = await Promise.all([
				meta,
				issues,
				refs,
			]).catch(() => [undefined, [], []] as const);
			if (!record || Date.now() - record.savedAt > MAX_AGE_MS)
				return null;
			return {
				version: record.version,
				needsSnapshot: !record.complete,
				meta: record.meta,
				issues: [...rows],
				refs: [...refRows],
			};
		},
		async save(change, state) {
			const db = await opening;
			if (!db || !state.meta) return;
			const tx = db.transaction(["meta", "issues", "refs"], "readwrite");
			const issues = tx.objectStore("issues");
			tx.objectStore("meta").put({
				key: "team",
				complete: true,
				version: change.version,
				meta: state.meta,
				savedAt: Date.now(),
			} satisfies MetaRecord);
			if (change.snapshot) {
				issues.clear();
				for (const row of state.issues.values()) issues.put(row);
			} else {
				for (const row of change.put) issues.put(row);
				for (const id of change.remove) issues.delete(id);
			}
			const refs = tx.objectStore("refs");
			for (const ref of change.refs) refs.put(ref);
			await done(tx).catch(() => {});
		},
		close() {
			void opening.then((db) => db?.close());
		},
	};
}

/** Keeps the copy in memory: for tests, and browsers without IndexedDB. */
export function memoryPersister(initial: Saved | null = null): Persister & {
	saved(): Saved | null;
} {
	let saved = initial;
	return {
		async load() {
			return saved && structuredClone(saved);
		},
		async save(change, state) {
			if (!state.meta) return;
			saved = structuredClone({
				version: change.version,
				meta: state.meta,
				issues: [...state.issues.values()],
				refs: [...state.refs.values()],
			});
		},
		close() {},
		saved: () => saved,
	};
}

function open(name: string): Promise<IDBDatabase | null> {
	if (typeof indexedDB === "undefined") return Promise.resolve(null);
	return new Promise((resolve) => {
		try {
			const opening = indexedDB.open(name, 1);
			opening.onupgradeneeded = () => {
				const db = opening.result;
				db.createObjectStore("meta", { keyPath: "key" });
				db.createObjectStore("issues", { keyPath: "id" });
				db.createObjectStore("refs", { keyPath: "ref" });
			};
			opening.onsuccess = () => resolve(opening.result);
			opening.onerror = () => resolve(null);
			opening.onblocked = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}

const request = <T>(req: IDBRequest): Promise<T> =>
	new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result as T);
		req.onerror = () => reject(req.error);
	});

const done = (tx: IDBTransaction): Promise<void> =>
	new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
