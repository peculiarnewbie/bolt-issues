import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { commit, type Receipt } from "./receipts";
import { parseKey } from "./wire";
import { newId } from "./ids";
import {
	comments,
	criteria,
	isClosed,
	issueEvents,
	issueLabels,
	issues,
	labels,
	leases,
	links,
	states,
	teams,
	tombstones,
	type StateCategory,
} from "./issues-sql";
import { conflict, invalid, notFound } from "./problem";
import { chunk, teamBatch, teamVersion } from "./sync";

type Db = DrizzleD1Database;

/** Who is writing: the person, the client, and the agent if one is. */
export type Author = {
	userId: string;
	/** `web`, `cli`, or an OAuth app's name. */
	via: string;
	/** The session or token the write came through. Leases bind to it. */
	credentialId: string;
	/**
	 * What is working for the person, such as the token's name. A lease's
	 * own label wins on the issue it holds.
	 */
	label?: string | null;
};

/** What every write needs. `onWrite` pokes the team's live sockets. */
export type WriteContext = {
	db: Db;
	author: Author;
	receipt?: Receipt | undefined;
	onWrite(team: string, version: number): void;
	now?: () => Date;
};

export type Written = { version: number };

export { parseKey };

const DEFAULT_STATES: { name: string; category: StateCategory }[] = [
	{ name: "Backlog", category: "backlog" },
	{ name: "Todo", category: "unstarted" },
	{ name: "In Progress", category: "started" },
	{ name: "In Review", category: "review" },
	{ name: "Done", category: "done" },
	{ name: "Canceled", category: "canceled" },
];

export async function createTeam(
	context: WriteContext,
	input: { key: string; name: string },
): Promise<{ key: string } & Written> {
	const key = input.key.toUpperCase();
	if (!/^[A-Z][A-Z0-9]{0,9}$/.test(key)) {
		throw invalid(
			`A team key is 1 to 10 letters and digits, starting with a letter, ` +
				`like WEB or OPS2. "${input.key}" isn't.`,
		);
	}
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const [existing] = await db
		.select({ key: teams.key })
		.from(teams)
		.where(eq(teams.key, key));
	if (existing) throw conflict(`There's already a team ${key}.`);
	const version = 1;
	await commit(
		db,
		context.receipt,
		[
			db
				.insert(teams)
				.values({ key, name: input.name, version, createdAt: now }),
			db.insert(states).values(
				DEFAULT_STATES.map((state, position) => ({
					id: newId(),
					team: key,
					...state,
					position,
				})),
			),
		],
		{ key, version },
	);
	context.onWrite(key, version);
	return { key, version };
}

export type IssueInput = {
	team: string;
	title: string;
	body?: string;
	stateId?: string;
	priority?: number;
	assigneeId?: string | null;
	labelIds?: string[];
	parentKey?: string | null;
	projectId?: string | null;
	startDate?: string | null;
	dueDate?: string | null;
	agentReady?: boolean;
	criteria?: string[];
};

export async function createIssue(
	context: WriteContext,
	input: IssueInput,
): Promise<{ id: string; key: string } & Written> {
	const { db, author } = context;
	const team = input.team.toUpperCase();
	const now = (context.now?.() ?? new Date()).toISOString();
	const teamStates = await statesOf(db, team);
	const state = input.stateId
		? stateIn(teamStates, input.stateId, team)
		: (teamStates.find((s) => s.category === "unstarted") ?? teamStates[0]);
	if (!state) throw notFound(`There's no team ${team}.`);
	const labelIds = await checkLabels(db, team, input.labelIds ?? []);
	const parentId = input.parentKey
		? (await issueByKey(db, input.parentKey)).id
		: null;
	const title = cleanTitle(input.title);

	const id = newId();
	const { version, results } = await teamBatch(
		context,
		team,
		[],
		[
			// Let the NOT NULL constraint roll back the whole batch before
			// the counter could allocate a number that JSON would round.
			db
				.update(teams)
				.set({
					lastNumber: sql`CASE WHEN ${teams.lastNumber} < ${Number.MAX_SAFE_INTEGER} THEN ${teams.lastNumber} + 1 END`,
				})
				.where(eq(teams.key, team)),
			db.insert(issues).values({
				id,
				team,
				number: sql`(SELECT last_number FROM teams WHERE key = ${team})`,
				title,
				body: input.body ?? "",
				stateId: state.id,
				priority: input.priority ?? 0,
				assigneeId: input.assigneeId ?? null,
				creatorId: author.userId,
				agentReady: input.agentReady ?? false,
				parentId,
				projectId: input.projectId ?? null,
				startDate: input.startDate ?? null,
				dueDate: input.dueDate ?? null,
				stateChangedAt: now,
				createdAt: now,
				updatedAt: now,
				closedAt: isClosed(state.category) ? now : null,
				version: teamVersion(team),
			}),
			...insertLabels(db, id, labelIds),
			...chunk(
				(input.criteria ?? []).map((text, position) => ({
					id: newId(),
					issueId: id,
					text,
					position,
				})),
				12,
			).map((rows) => db.insert(criteria).values(rows)),
			event(db, context, id, "created", { title }, now),
			db
				.select({ number: issues.number })
				.from(issues)
				.where(eq(issues.id, id)),
		],
		{
			related: parentId ? [parentId] : [],
			fields: sql`json_object('id', ${id}, 'key', ${team} || '-' || (SELECT last_number FROM teams WHERE key = ${team}))`,
		},
	).catch((error) => {
		for (let cause = error; cause instanceof Error; cause = cause.cause) {
			if (
				cause.message.includes(
					"NOT NULL constraint failed: teams.last_number",
				)
			)
				throw conflict(
					`Start a new team. ${team} has exhausted its safe issue numbers.`,
				);
		}
		throw error;
	});
	const [created] = results.at(-1) as { number: number }[];
	return { id, key: `${team}-${created!.number}`, version };
}

export type IssuePatch = Partial<
	Omit<IssueInput, "team" | "criteria" | "parentKey">
> & { parentKey?: string | null; position?: number | null };

const FIELDS = [
	"title",
	"body",
	"stateId",
	"priority",
	"assigneeId",
	"projectId",
	"startDate",
	"dueDate",
	"agentReady",
	"position",
] as const;

/**
 * Changes an issue's fields. Only the fields given change, and each change
 * is recorded in the issue's history. `labelIds` replaces the labels.
 */
export async function updateIssue(
	context: WriteContext,
	key: string,
	patch: IssuePatch,
): Promise<Written> {
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const issue = await issueByKey(db, key);
	const set: Partial<typeof issues.$inferInsert> = {};
	const changes: Record<string, { from: unknown; to: unknown }> = {};
	for (const field of FIELDS) {
		const to =
			field === "title" && patch.title !== undefined
				? cleanTitle(patch.title)
				: patch[field];
		if (to === undefined || to === issue[field]) continue;
		(set as Record<string, unknown>)[field] = to;
		if (field !== "body") changes[field] = { from: issue[field], to };
		else changes[field] = { from: null, to: null };
	}
	if (set.stateId !== undefined) {
		const state = stateIn(
			await statesOf(db, issue.team),
			set.stateId,
			issue.team,
		);
		Object.assign(set, moveTo(issue, state, now));
	}
	if (patch.parentKey !== undefined) {
		const parentId = patch.parentKey
			? (await issueByKey(db, patch.parentKey)).id
			: null;
		if (parentId === issue.id)
			throw invalid("An issue can't be its own parent.");
		if (parentId !== issue.parentId) {
			set.parentId = parentId;
			changes.parent = { from: issue.parentId, to: parentId };
		}
	}
	const writes: BatchItem<"sqlite">[] = [];
	if (patch.labelIds !== undefined) {
		const after = (
			await checkLabels(db, issue.team, patch.labelIds)
		).sort();
		const current = await db
			.select({ labelId: issueLabels.labelId })
			.from(issueLabels)
			.where(eq(issueLabels.issueId, issue.id));
		const before = current.map((row) => row.labelId).sort();
		if (before.join() !== after.join()) {
			writes.push(
				db.delete(issueLabels).where(eq(issueLabels.issueId, issue.id)),
			);
			writes.push(...insertLabels(db, issue.id, after));
			changes.labels = { from: before, to: after };
		}
	}
	if (Object.keys(changes).length === 0) {
		const [team] = await db
			.select({ version: teams.version })
			.from(teams)
			.where(eq(teams.key, issue.team));
		return { version: team!.version };
	}
	set.updatedAt = now;
	writes.push(
		db.update(issues).set(set).where(eq(issues.id, issue.id)),
		event(db, context, issue.id, "updated", changes, now),
	);
	const touched: string[] = [];
	if (issue.parentId) touched.push(issue.parentId);
	if (set.parentId) touched.push(set.parentId);
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		writes,
		{ related: touched },
	);
	return { version };
}

/** Deletes an issue and everything attached to it. Its sub-issues stay. */
export async function deleteIssue(
	context: WriteContext,
	key: string,
): Promise<Written> {
	const { db } = context;
	const issue = await issueByKey(db, key);
	const children = await db
		.select({ id: issues.id })
		.from(issues)
		.where(eq(issues.parentId, issue.id));
	// An incoming link disappears from the other issue when its source goes away.
	const linked = await db
		.select({ id: issues.id })
		.from(links)
		.innerJoin(
			issues,
			eq(links.target, sql`${issues.team} || '-' || ${issues.number}`),
		)
		.where(eq(links.issueId, issue.id));
	const touched = [...children, ...linked].map((child) => child.id);
	if (issue.parentId) touched.push(issue.parentId);
	const { version } = await teamBatch(
		context,
		issue.team,
		[],
		[
			db
				.update(issues)
				.set({ parentId: null })
				.where(eq(issues.parentId, issue.id)),
			db.delete(issueLabels).where(eq(issueLabels.issueId, issue.id)),
			db.delete(criteria).where(eq(criteria.issueId, issue.id)),
			db.delete(comments).where(eq(comments.issueId, issue.id)),
			db.delete(issueEvents).where(eq(issueEvents.issueId, issue.id)),
			db.delete(links).where(eq(links.issueId, issue.id)),
			db.delete(leases).where(eq(leases.issueId, issue.id)),
			db.delete(issues).where(eq(issues.id, issue.id)),
			db
				.insert(tombstones)
				.values({
					team: issue.team,
					issueId: issue.id,
					version: teamVersion(issue.team),
				})
				.onConflictDoUpdate({
					target: [tombstones.team, tombstones.issueId],
					set: { version: teamVersion(issue.team) },
				}),
		],
		{ related: touched },
	);
	return { version };
}

/** The issue row for a key, or a 404 that names the key. */
export async function issueByKey(db: Db, key: string) {
	const parsed = parseKey(key);
	if (!parsed) {
		throw invalid(`"${key}" isn't an issue key. Keys look like WEB-12.`);
	}
	const [issue] = await db
		.select()
		.from(issues)
		.where(
			and(eq(issues.team, parsed.team), eq(issues.number, parsed.number)),
		);
	if (!issue)
		throw notFound(`There's no issue ${parsed.team}-${parsed.number}.`);
	return issue;
}

/**
 * The label a write to an issue records: the label of the lease the
 * author's credential holds on it, else the author's own.
 */
export function authorLabel(
	context: Pick<WriteContext, "author">,
	issueId: string,
	at: string,
): SQL {
	const { userId, credentialId, label = null } = context.author;
	return sql`COALESCE((SELECT ${leases.label} FROM ${leases} WHERE ${leases.issueId} = ${issueId} AND ${leases.holderId} = ${userId} AND ${leases.credentialId} = ${credentialId} AND ${leases.expiresAt} > ${at}), ${label})`;
}

/** An `issue_events` insert for a batch, attributed to the author. */
export function event(
	db: Db,
	context: Pick<WriteContext, "author">,
	issueId: string,
	kind: string,
	detail: Record<string, unknown>,
	at: string,
) {
	return db.insert(issueEvents).values({
		id: newId(),
		issueId,
		kind,
		actorId: context.author.userId,
		via: context.author.via,
		label: authorLabel(context, issueId, at),
		detail,
		createdAt: at,
	});
}

const statesOf = (db: Db, team: string) =>
	db
		.select({ id: states.id, name: states.name, category: states.category })
		.from(states)
		.where(eq(states.team, team))
		.orderBy(asc(states.position));

/** The fields that move an issue to `state` at `at`. */
export function moveTo(
	issue: { closedAt: string | null },
	state: { id: string; category: StateCategory },
	at: string,
) {
	return {
		stateId: state.id,
		stateChangedAt: at,
		closedAt: isClosed(state.category) ? (issue.closedAt ?? at) : null,
	};
}

/** The state with `id` among a team's, or a 422 that lists them. */
export function stateIn(
	teamStates: { id: string; name: string; category: StateCategory }[],
	id: string,
	team: string,
) {
	const state = teamStates.find((s) => s.id === id);
	if (state) return state;
	const names = teamStates.map((s) => `${s.name} (${s.id})`).join(", ");
	throw invalid(`That state isn't one of ${team}'s: ${names}.`);
}

async function checkLabels(db: Db, team: string, ids: readonly string[]) {
	const unique = [...new Set(ids)];
	for (const part of chunk(unique, 50)) {
		const found = await db
			.select({ id: labels.id })
			.from(labels)
			.where(and(eq(labels.team, team), inArray(labels.id, part)));
		if (found.length !== part.length) {
			throw invalid(
				`Some labels aren't ${team}'s. List them with listLabels.`,
			);
		}
	}
	return unique;
}

// Two bindings per row. All chunks commit in the issue's batch.
function insertLabels(db: Db, issueId: string, ids: string[]) {
	return chunk(ids, 50).map((part) =>
		db
			.insert(issueLabels)
			.values(part.map((labelId) => ({ issueId, labelId }))),
	);
}

function cleanTitle(title: string): string {
	const clean = title.trim();
	if (clean.length === 0) throw invalid("An issue needs a title.");
	if (clean.length > 300)
		throw invalid("Keep the title under 300 characters.");
	return clean;
}
