import { and, asc, eq, gt, lt, max } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { eventCursors, events } from "./events-sql";
import type { Ref } from "./ports";

type Db = DrizzleD1Database;

type PullRequest = {
	title: string;
	body: string;
	url: string;
	head: string;
	base: string;
	author?: string;
};

/**
 * Every kind of event and its payload. A module adds its own kinds by
 * augmenting this interface:
 *
 * ```ts
 * declare module "@bolt-issues/core" {
 * 	interface EventPayloads { "deploy.finished": { url: string } }
 * }
 * ```
 */
export interface EventPayloads {
	"pr.opened": PullRequest & { draft: boolean };
	"pr.edited": PullRequest & { draft: boolean };
	"pr.ready": PullRequest;
	"pr.drafted": PullRequest;
	"pr.merged": PullRequest & { sha: string };
	"pr.closed": PullRequest;
	"pr.pushed": { sha: string };
	push: { ref: string; before: string; after: string };
	check: {
		sha: string;
		name: string;
		state: "pending" | "passing" | "failing";
		url?: string;
		summary?: string;
	};
}

export type EventKind = keyof EventPayloads & string;

export type NewEvent<K extends EventKind = EventKind> = {
	/** The source's id for this event. Appending it twice is a no-op. */
	id: string;
	/** The module that produced it: "github", "git", "ci". */
	source: string;
	kind: K;
	subject: Ref;
	payload: EventPayloads[K];
	at?: string;
};

export type LoggedEvent = {
	[K in EventKind]: {
		seq: number;
		id: string;
		source: string;
		kind: K;
		subject: Ref;
		payload: EventPayloads[K];
		at: string;
	};
}[EventKind];

/**
 * Handles one event. Consumers must be idempotent: an event can reach a
 * consumer twice if two drains overlap or a drain dies part way.
 */
export type Consumer = (event: LoggedEvent) => Promise<void>;

/**
 * The statement that appends an event. Put it in the same `db.batch` as
 * the write that caused it, so both happen or neither does.
 */
export const appendEvent = <K extends EventKind>(db: Db, event: NewEvent<K>) =>
	db
		.insert(events)
		.values({
			id: event.id,
			source: event.source,
			kind: event.kind,
			subject: event.subject,
			payload: event.payload as Record<string, unknown>,
			at: event.at ?? new Date().toISOString(),
		})
		.onConflictDoNothing();

const PAGE = 100;

export type DrainOptions = {
	/** Stop a consumer after this many events in one drain. */
	limit?: number;
	/** Where failures are reported. Defaults to `console.error`. */
	report?: (consumer: string, event: LoggedEvent, error: unknown) => void;
};

/**
 * Runs every consumer over the events it hasn't seen, in order. Run it
 * after appending (in `waitUntil`) and from the cron.
 *
 * A consumer that throws stops at that event, records the error on its
 * cursor and tries again next time. It never skips an event.
 */
export async function drain(
	db: Db,
	consumers: Readonly<Record<string, Consumer>>,
	options: DrainOptions = {},
): Promise<void> {
	const limit = options.limit ?? 1000;
	const report =
		options.report ??
		((name, event, error) =>
			console.error(
				`consumer ${name} failed at event ${event.seq}`,
				error,
			));
	await Promise.all(
		Object.entries(consumers).map(([name, handle]) =>
			drainOne(db, name, handle, limit, report),
		),
	);
}

async function drainOne(
	db: Db,
	name: string,
	handle: Consumer,
	limit: number,
	report: NonNullable<DrainOptions["report"]>,
): Promise<void> {
	const start = await cursorOf(db, name);
	if (start === null) return;
	let at = start;
	let handled = 0;
	let failure: { event: LoggedEvent; error: unknown } | null = null;
	while (handled < limit && failure === null) {
		const page = (await db
			.select()
			.from(events)
			.where(gt(events.seq, at))
			.orderBy(asc(events.seq))
			.limit(Math.min(PAGE, limit - handled))) as LoggedEvent[];
		for (const event of page) {
			try {
				await handle(event);
			} catch (error) {
				failure = { event, error };
				break;
			}
			at = event.seq;
			handled++;
		}
		if (page.length < PAGE) break;
	}
	if (failure) report(name, failure.event, failure.error);
	else if (at === start) return;
	await db
		.update(eventCursors)
		.set(
			failure
				? {
						seq: at,
						error: describe(failure.error),
						failedAt: new Date().toISOString(),
					}
				: { seq: at, error: null, failedAt: null },
		)
		// Never move a cursor backwards: a slower, overlapping drain may
		// finish after a faster one.
		.where(
			and(
				eq(eventCursors.consumer, name),
				at > start
					? lt(eventCursors.seq, at)
					: eq(eventCursors.seq, at),
			),
		);
}

/**
 * A consumer's position. A consumer seen for the first time starts at the
 * end of the log, so turning a module on doesn't replay history; this
 * returns null for it, as there is nothing to do yet.
 */
async function cursorOf(db: Db, name: string): Promise<number | null> {
	const [cursor] = await db
		.select({ seq: eventCursors.seq })
		.from(eventCursors)
		.where(eq(eventCursors.consumer, name));
	if (cursor) return cursor.seq;
	const [end] = await db.select({ seq: max(events.seq) }).from(events);
	await db
		.insert(eventCursors)
		.values({ consumer: name, seq: end?.seq ?? 0 })
		.onConflictDoNothing();
	return null;
}

const describe = (error: unknown) =>
	error instanceof Error ? error.message : String(error);
