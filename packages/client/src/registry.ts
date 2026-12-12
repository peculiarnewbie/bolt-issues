import { indexedDbPersister } from "./persist";
import { httpSource } from "./source";
import { openTeamCache, type TeamCache } from "./team-cache";

/** Teams kept warm, sockets open, so switching back is instant. */
export const WARM_TEAMS = 4;

const caches = new Map<string, TeamCache>();

/**
 * The shared cache for a team, opened on first use. `owner` is the signed-in
 * person's id: each person gets their own IndexedDB copy, so a shared
 * browser never shows one person's cache to another.
 */
export function teamCache(
	owner: string,
	team: string,
	open: (team: string, name: string) => TeamCache = (team, name) =>
		openTeamCache(team, {
			source: httpSource(),
			persister: indexedDbPersister(name),
		}),
): TeamCache {
	const key = `${owner}:${team}`;
	let cache = caches.get(key);
	if (cache) {
		caches.delete(key);
	} else {
		cache = open(team, `bolt-issues:${owner}:${team}:v1`);
	}
	caches.set(key, cache);
	for (const [oldest, old] of caches) {
		if (caches.size <= WARM_TEAMS) break;
		old.close();
		caches.delete(oldest);
	}
	return cache;
}

/** Closes every cache, as when someone signs out. */
export function closeTeamCaches(): void {
	for (const cache of caches.values()) cache.close();
	caches.clear();
}

/**
 * Closes every cache and deletes a person's IndexedDB copies, so the next
 * person on a shared browser can't read them.
 */
export async function forgetTeamCaches(owner: string): Promise<void> {
	closeTeamCaches();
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
