import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	isNull,
	sql,
	type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";
import { issueByKey } from "./issues";
import {
	criteria,
	issueEvents,
	issueLabels,
	issues,
	leases,
	links,
	states,
	teams,
	STATE_CATEGORIES,
	type LinkRole,
	type StateCategory,
} from "./issues-sql";
import { invalid } from "./problem";

type Db = DrizzleD1Database;

const nowOf = (now?: string | { now?: string }) =>
	typeof now === "string" ? now : (now?.now ?? new Date().toISOString());

export type IssueCriterion = {
	id: string;
	issueId: string;
	text: string;
	done: boolean;
	doneBy: string | null;
	doneAt: string | null;
	position: number;
};

export type IssueEvent = {
	id: string;
	issueId: string;
	kind: string;
	actorId: string | null;
	via: string;
	label: string | null;
	detail: Record<string, unknown>;
	createdAt: string;
};

export type HistoryPage = {
	events: IssueEvent[];
	nextBefore?: string;
};

const HISTORY_PAGE = 50;

function historyQuery(db: Db, issueId: string, before?: IssueEvent) {
	return db
		.select()
		.from(issueEvents)
		.where(
			and(
				eq(issueEvents.issueId, issueId),
				before &&
					sql`(${issueEvents.createdAt}, ${issueEvents.id}) < (${before.createdAt}, ${before.id})`,
			),
		)
		.orderBy(desc(issueEvents.createdAt), desc(issueEvents.id))
		.limit(HISTORY_PAGE + 1);
}

function historyPage(events: IssueEvent[]): HistoryPage {
	if (events.length <= HISTORY_PAGE) return { events };
	return {
		events: events.slice(0, HISTORY_PAGE),
		nextBefore: events[HISTORY_PAGE - 1]!.id,
	};
}

/** Use the same (timestamp, id) ordering even when new events arrive between pages. */
export async function listIssueHistory(
	db: Db,
	key: string,
	before?: string,
): Promise<HistoryPage> {
	const issue = await issueByKey(db, key);
	if (!before) return historyPage(await historyQuery(db, issue.id));
	const [cursor] = await db
		.select()
		.from(issueEvents)
		.where(
			and(eq(issueEvents.issueId, issue.id), eq(issueEvents.id, before)),
		);
	if (!cursor)
		throw invalid(
			"Use nextBefore from this issue's history or omit before to start over.",
		);
	return historyPage(await historyQuery(db, issue.id, cursor));
}

/** Everything the issue page needs, in one batch of selects. */
export type IssueDetail = HistoryPage & {
	id: string;
	key: string;
	team: string;
	number: number;
	title: string;
	body: string;
	stateId: string;
	priority: number;
	assigneeId: string | null;
	creatorId: string;
	agentReady: boolean;
	parentId: string | null;
	projectId: string | null;
	startDate: string | null;
	dueDate: string | null;
	position: number | null;
	stateChangedAt: string;
	createdAt: string;
	updatedAt: string;
	closedAt: string | null;
	version: number;
	labelIds: string[];
	criteria: IssueCriterion[];
	links: { target: string; role: LinkRole }[];
	incoming: { key: string; issueId: string; role: LinkRole }[];
	lease: { holderId: string; label: string | null; expiresAt: string } | null;
	parent: { key: string; title: string } | null;
	subIssues: { key: string; title: string; stateId: string }[];
};

const keyOf = (team: string, number: number) => `${team}-${number}`;

/**
 * One issue with its criteria, links both ways, lease, parent, sub-issues
 * and its 50 newest history events. Comments are separate (listComments).
 */
export async function getIssue(
	db: Db,
	key: string,
	nowInput?: string | { now?: string },
): Promise<IssueDetail> {
	const now = nowOf(nowInput);
	const issue = await issueByKey(db, key);
	const ownKey = keyOf(issue.team, issue.number);
	const source = alias(issues, "source_issue");
	const results = (await db.batch([
		db
			.select({ labelId: issueLabels.labelId })
			.from(issueLabels)
			.where(eq(issueLabels.issueId, issue.id)),
		db
			.select()
			.from(criteria)
			.where(eq(criteria.issueId, issue.id))
			.orderBy(asc(criteria.position), asc(criteria.id)),
		db
			.select({ target: links.target, role: links.role })
			.from(links)
			.where(eq(links.issueId, issue.id))
			.orderBy(asc(links.target)),
		db
			.select({
				issueId: links.issueId,
				role: links.role,
				team: source.team,
				number: source.number,
			})
			.from(links)
			.innerJoin(source, eq(source.id, links.issueId))
			.where(eq(links.target, ownKey))
			.orderBy(asc(source.number)),
		db
			.select({
				holderId: leases.holderId,
				label: leases.label,
				expiresAt: leases.expiresAt,
			})
			.from(leases)
			.where(
				and(eq(leases.issueId, issue.id), gt(leases.expiresAt, now)),
			),
		db
			.select({
				team: issues.team,
				number: issues.number,
				title: issues.title,
			})
			.from(issues)
			.where(eq(issues.id, issue.parentId ?? "")),
		db
			.select({
				team: issues.team,
				number: issues.number,
				title: issues.title,
				stateId: issues.stateId,
			})
			.from(issues)
			.where(eq(issues.parentId, issue.id))
			.orderBy(asc(issues.number)),
		historyQuery(db, issue.id),
	] as unknown as [BatchItem<"sqlite">])) as unknown as [
		{ labelId: string }[],
		IssueCriterion[],
		{ target: string; role: LinkRole }[],
		{ issueId: string; role: LinkRole; team: string; number: number }[],
		{ holderId: string; label: string | null; expiresAt: string }[],
		{ team: string; number: number; title: string }[],
		{ team: string; number: number; title: string; stateId: string }[],
		IssueEvent[],
	];
	const [
		labelRows,
		criterionRows,
		linkRows,
		incomingRows,
		leaseRows,
		parentRows,
		subRows,
		eventRows,
	] = results;
	return {
		id: issue.id,
		key: ownKey,
		team: issue.team,
		number: issue.number,
		title: issue.title,
		body: issue.body,
		stateId: issue.stateId,
		priority: issue.priority,
		assigneeId: issue.assigneeId,
		creatorId: issue.creatorId,
		agentReady: Boolean(issue.agentReady),
		parentId: issue.parentId,
		projectId: issue.projectId,
		startDate: issue.startDate,
		dueDate: issue.dueDate,
		position: issue.position,
		stateChangedAt: issue.stateChangedAt,
		createdAt: issue.createdAt,
		updatedAt: issue.updatedAt,
		closedAt: issue.closedAt,
		version: issue.version,
		labelIds: labelRows.map((row) => row.labelId),
		criteria: criterionRows.map((row) => ({
			...row,
			done: Boolean(row.done),
		})),
		links: linkRows.map((row) => ({ target: row.target, role: row.role })),
		incoming: incomingRows.map((row) => ({
			key: keyOf(row.team, row.number),
			issueId: row.issueId,
			role: row.role,
		})),
		lease: leaseRows[0] ?? null,
		parent: parentRows[0]
			? {
					key: keyOf(parentRows[0].team, parentRows[0].number),
					title: parentRows[0].title,
				}
			: null,
		subIssues: subRows.map((row) => ({
			key: keyOf(row.team, row.number),
			title: row.title,
			stateId: row.stateId,
		})),
		...historyPage(eventRows),
	};
}

export type ListIssuesInput = {
	team?: string;
	/** A state category (`started`) or a state id. */
	state?: string;
	assigneeId?: string;
	labelId?: string;
	/** True lists only agent-ready issues; false or omitted lists all. */
	agentReady?: boolean;
	/** Case-insensitive match on the title. */
	search?: string;
	/** True includes closed issues as well; false (default) lists open only. */
	closed?: boolean;
	limit?: number;
	offset?: number;
};

/** A compact issue row: what an agent scans to find work. */
export type IssueSummary = {
	key: string;
	title: string;
	stateId: string;
	category: StateCategory;
	priority: number;
	assigneeId: string | null;
	labelIds: string[];
	agentReady: boolean;
	updatedAt: string;
	lease: { label: string | null; expiresAt: string } | null;
};

const chunk = <T>(items: readonly T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let at = 0; at < items.length; at += size) {
		out.push(items.slice(at, at + size));
	}
	return out;
};

/**
 * Finds issues across teams: most urgent first (0 none last), then most
 * recently updated. Open issues only, unless `closed` is true.
 */
export async function listIssues(
	db: Db,
	input: ListIssuesInput | string = {},
	nowInput?: string | { now?: string },
): Promise<IssueSummary[]> {
	const filters: ListIssuesInput =
		typeof input === "string" ? { team: input } : input;
	const now = nowOf(nowInput);
	const limit = filters.limit ?? 50;
	if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
		throw invalid("limit must be a whole number from 1 to 200.");
	}
	const offset = filters.offset ?? 0;
	if (!Number.isInteger(offset) || offset < 0) {
		throw invalid("offset must be a whole number of 0 or more.");
	}
	const conditions: SQL[] = [];
	if (filters.team)
		conditions.push(eq(issues.team, filters.team.toUpperCase()));
	if (filters.state) {
		if ((STATE_CATEGORIES as readonly string[]).includes(filters.state)) {
			conditions.push(
				inArray(
					issues.stateId,
					db
						.select({ id: states.id })
						.from(states)
						.where(
							eq(states.category, filters.state as StateCategory),
						),
				),
			);
		} else {
			conditions.push(eq(issues.stateId, filters.state));
		}
	}
	if (filters.assigneeId) {
		conditions.push(eq(issues.assigneeId, filters.assigneeId));
	}
	if (filters.labelId) {
		conditions.push(
			inArray(
				issues.id,
				db
					.select({ issueId: issueLabels.issueId })
					.from(issueLabels)
					.where(eq(issueLabels.labelId, filters.labelId)),
			),
		);
	}
	if (filters.agentReady === true) {
		conditions.push(eq(issues.agentReady, true));
	}
	if (filters.search?.trim()) {
		const pattern =
			"%" +
			filters.search
				.trim()
				.toLowerCase()
				.replace(/[\\%_]/g, "\\$&") +
			"%";
		conditions.push(
			sql`lower(${issues.title}) like ${pattern} escape '\\'`,
		);
	}
	if (filters.closed !== true) conditions.push(isNull(issues.closedAt));

	const rows = await db
		.select({
			id: issues.id,
			team: issues.team,
			number: issues.number,
			title: issues.title,
			stateId: issues.stateId,
			category: states.category,
			priority: issues.priority,
			assigneeId: issues.assigneeId,
			agentReady: issues.agentReady,
			updatedAt: issues.updatedAt,
		})
		.from(issues)
		.innerJoin(states, eq(states.id, issues.stateId))
		.where(conditions.length > 0 ? and(...conditions) : undefined)
		.orderBy(
			sql`case when ${issues.priority} = 0 then 1 else 0 end asc`,
			asc(issues.priority),
			desc(issues.updatedAt),
			desc(issues.number),
			asc(issues.team),
		)
		.limit(limit)
		.offset(offset);
	if (rows.length === 0) return [];

	const ids = rows.map((row) => row.id);
	const labelIdsOf = new Map<string, string[]>();
	const leaseOf = new Map<
		string,
		{ label: string | null; expiresAt: string }
	>();
	// Chunked at 50: D1 allows 100 bound params a statement.
	for (const part of chunk(ids, 50)) {
		const labelRows = await db
			.select({
				issueId: issueLabels.issueId,
				labelId: issueLabels.labelId,
			})
			.from(issueLabels)
			.where(inArray(issueLabels.issueId, part));
		for (const row of labelRows) {
			const list = labelIdsOf.get(row.issueId) ?? [];
			list.push(row.labelId);
			labelIdsOf.set(row.issueId, list);
		}
		const leaseRows = await db
			.select({
				issueId: leases.issueId,
				label: leases.label,
				expiresAt: leases.expiresAt,
			})
			.from(leases)
			.where(
				and(inArray(leases.issueId, part), gt(leases.expiresAt, now)),
			);
		for (const row of leaseRows) {
			leaseOf.set(row.issueId, {
				label: row.label,
				expiresAt: row.expiresAt,
			});
		}
	}
	return rows.map((row) => ({
		key: keyOf(row.team, row.number),
		title: row.title,
		stateId: row.stateId,
		category: row.category,
		priority: row.priority,
		assigneeId: row.assigneeId,
		labelIds: (labelIdsOf.get(row.id) ?? []).sort(),
		agentReady: Boolean(row.agentReady),
		updatedAt: row.updatedAt,
		lease: leaseOf.get(row.id) ?? null,
	}));
}

export type TeamSummary = {
	key: string;
	name: string;
	open?: number;
	inProgress?: number;
	inReview?: number;
	agentReady?: number;
	yours?: number;
};

/** All teams in one query. Keep teams with no open issues in the result. */
export async function listTeams(
	db: Db,
	userId: string,
	overview = false,
): Promise<TeamSummary[]> {
	if (!overview)
		return db
			.select({ key: teams.key, name: teams.name })
			.from(teams)
			.orderBy(asc(teams.key));
	return db
		.select({
			key: teams.key,
			name: teams.name,
			open: sql<number>`count(${issues.id})`,
			inProgress: sql<number>`count(*) filter (where ${states.category} = 'started')`,
			inReview: sql<number>`count(*) filter (where ${states.category} = 'review')`,
			agentReady: sql<number>`count(*) filter (where ${issues.agentReady} = 1)`,
			yours: sql<number>`count(*) filter (where ${issues.assigneeId} = ${userId})`,
		})
		.from(teams)
		.leftJoin(
			issues,
			and(eq(issues.team, teams.key), isNull(issues.closedAt)),
		)
		.leftJoin(states, eq(states.id, issues.stateId))
		.groupBy(teams.key)
		.orderBy(asc(teams.key));
}
