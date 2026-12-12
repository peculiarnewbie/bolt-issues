import { desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { newId } from "./ids";
import { event, issueByKey, type WriteContext, type Written } from "./issues";
import { criteria, issues, teams } from "./issues-sql";
import { invalid, notFound } from "./problem";
import { teamBatch } from "./sync";

type Db = DrizzleD1Database;

export type CriterionPatch = { text?: string; done?: boolean };

const cleanText = (text: string) => {
	const clean = text.trim();
	if (clean.length === 0) {
		throw invalid("A criterion needs text. Say what done means.");
	}
	if (clean.length > 500) {
		throw invalid("Keep a criterion under 500 characters.");
	}
	return clean;
};

/** Adds a criterion after the issue's last one. */
export async function addCriterion(
	context: WriteContext,
	key: string,
	input: string | { text: string },
): Promise<{ id: string } & Written> {
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const issue = await issueByKey(db, key);
	const text = cleanText(typeof input === "string" ? input : input.text);
	const [last] = await db
		.select({ position: criteria.position })
		.from(criteria)
		.where(eq(criteria.issueId, issue.id))
		.orderBy(desc(criteria.position))
		.limit(1);
	const id = newId();
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		[
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(eq(issues.id, issue.id)),
			db.insert(criteria).values({
				id,
				issueId: issue.id,
				text,
				position: (last?.position ?? -1) + 1,
			}),
			event(
				db,
				context,
				issue.id,
				"criterion_added",
				{ criterionId: id, text },
				now,
			),
		],
		{ fields: { id } },
	);
	return { id, version };
}

async function criterionOf(db: Db, criterionId: string) {
	const [criterion] = await db
		.select()
		.from(criteria)
		.where(eq(criteria.id, criterionId));
	if (!criterion) {
		throw notFound(
			`There's no criterion ${criterionId}. Get the issue with ` +
				`getIssue to see its criteria.`,
		);
	}
	const [issue] = await db
		.select()
		.from(issues)
		.where(eq(issues.id, criterion.issueId));
	if (!issue)
		throw notFound(`There's no issue for criterion ${criterionId}.`);
	return { criterion, issue };
}

/**
 * Changes a criterion's text or done state. Checking it records who did
 * it and when; unchecking clears both. A change that changes nothing
 * returns the team's current version without a bump.
 */
export async function updateCriterion(
	context: WriteContext,
	criterionId: string,
	patch: CriterionPatch,
): Promise<Written> {
	const { db } = context;
	const { criterion, issue } = await criterionOf(db, criterionId);
	const text = patch.text === undefined ? undefined : cleanText(patch.text);
	const textChanged = text !== undefined && text !== criterion.text;
	const doneChanged =
		patch.done !== undefined && patch.done !== criterion.done;
	if (!textChanged && !doneChanged) {
		const [team] = await db
			.select({ version: teams.version })
			.from(teams)
			.where(eq(teams.key, issue.team));
		return { version: team!.version };
	}
	const now = (context.now?.() ?? new Date()).toISOString();
	const set: Partial<typeof criteria.$inferInsert> = {};
	if (textChanged) set.text = text;
	if (doneChanged && patch.done) {
		set.done = true;
		set.doneBy = context.author.userId;
		set.doneAt = now;
	}
	if (doneChanged && !patch.done) {
		set.done = false;
		set.doneBy = null;
		set.doneAt = null;
	}
	const writes: BatchItem<"sqlite">[] = [
		db
			.update(issues)
			.set({ updatedAt: now })
			.where(eq(issues.id, issue.id)),
		db.update(criteria).set(set).where(eq(criteria.id, criterion.id)),
	];
	if (doneChanged) {
		writes.push(
			event(
				db,
				context,
				issue.id,
				patch.done ? "criterion_checked" : "criterion_unchecked",
				{ criterionId },
				now,
			),
		);
	}
	if (textChanged) {
		writes.push(
			event(
				db,
				context,
				issue.id,
				"criterion_edited",
				{ criterionId, text },
				now,
			),
		);
	}
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		writes,
	);
	return { version };
}

/** Removes a criterion from its issue. */
export async function removeCriterion(
	context: WriteContext,
	criterionId: string,
): Promise<Written> {
	const { db } = context;
	const { criterion, issue } = await criterionOf(db, criterionId);
	const now = (context.now?.() ?? new Date()).toISOString();
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		[
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(eq(issues.id, issue.id)),
			db.delete(criteria).where(eq(criteria.id, criterion.id)),
			event(
				db,
				context,
				issue.id,
				"criterion_removed",
				{ criterionId, text: criterion.text },
				now,
			),
		],
	);
	return { version };
}
