import { drizzle } from "drizzle-orm/d1";
import type { Services } from "@bolt-issues/api";
import type { Env } from "./env";

let current: Services<Env> | undefined;

/** Called once per isolate by worker.ts, before the first request. */
export function startServices(
	env: Env,
	waitUntil: (promise: Promise<unknown>) => void,
): Services<Env> {
	let db: Services<Env>["db"] | undefined;
	current ??= {
		env,
		get db() {
			return (db ??= drizzle(env.DB));
		},
		waitUntil,
		poke(team, version) {
			const room = env.SYNC_ROOM;
			if (!room) return;
			waitUntil(
				room
					.getByName(team)
					.poke({ version })
					.catch((error: unknown) =>
						// Tabs also pull on focus and reconnect; a lost poke is late, not lost.
						console.error(`poking ${team} failed`, error),
					),
			);
		},
	};
	return current;
}

/**
 * The isolate's bindings and database. Call it inside handlers, consumers
 * and jobs, never while routes are being built: the ahead-of-time build
 * imports the routes under Bun, where there are no bindings.
 */
export function services(): Services<Env> {
	if (!current) throw new Error("services() was called before startup");
	return current;
}

/** For tests: services over a test database. */
export function useServices(next: Services<Env>): void {
	current = next;
}
