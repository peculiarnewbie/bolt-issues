import { indexedDbPersister } from "./persist";
import { httpSource } from "./source";
import { createTeamRegistry, WARM_TEAMS } from "./store";
import { openTeamCache, type TeamCache } from "./team-cache";

export { WARM_TEAMS };

const caches = createTeamRegistry<TeamCache>((team, name) =>
	openTeamCache(team, {
		source: httpSource(),
		persister: indexedDbPersister(name),
	}),
);

/**
 * The shared cache for a team, opened on first use. `owner` is the signed-in
 * person's id: each person gets their own IndexedDB copy, so a shared
 * browser never shows one person's cache to another.
 */
export const teamCache = caches.get;

/** Closes every cache, as when someone signs out. */
export const closeTeamCaches = caches.closeAll;

/**
 * Closes every cache and deletes a person's IndexedDB copies, so the next
 * person on a shared browser can't read them.
 */
export const forgetTeamCaches = caches.forget;
