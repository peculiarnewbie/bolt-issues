import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { WriteContext } from "./issues";
import { views } from "./issues-sql";
import { commit } from "./receipts";
import { invalid } from "./problem";

type Db = DrizzleD1Database;

export type ViewState = Record<string, unknown>;

/** The caller's last-used view of a team's list, or null if none saved. */
export async function getView(
	db: Db,
	userId: string,
	team: string,
): Promise<ViewState | null> {
	const [row] = await db
		.select({ view: views.view })
		.from(views)
		.where(
			and(
				eq(views.userId, userId),
				eq(views.team, team.toUpperCase()),
				eq(views.name, ""),
			),
		);
	return row?.view ?? null;
}

/**
 * Saves the caller's last-used view of a team's list. It is personal UI
 * state: no team version bump, no poke, no issue event.
 */
export async function saveView(
	context: Pick<WriteContext, "db" | "author" | "now" | "receipt">,
	team: string,
	view: ViewState,
): Promise<ViewState> {
	if (typeof view !== "object" || view === null || Array.isArray(view)) {
		throw invalid("A view is a JSON object of UI state.");
	}
	const key = team.toUpperCase();
	if (key.length === 0) throw invalid("A view belongs to a team.");
	const now = (context.now?.() ?? new Date()).toISOString();
	const { db } = context;
	await commit(
		db,
		context.receipt,
		[
			db
				.insert(views)
				.values({
					userId: context.author.userId,
					team: key,
					name: "",
					view,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [views.userId, views.team, views.name],
					set: { view, updatedAt: now },
				}),
		],
		view,
	);
	return view;
}
