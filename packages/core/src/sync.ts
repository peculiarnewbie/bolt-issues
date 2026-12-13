import { and, asc, eq, gt, inArray, isNull, ne, sql, SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";
import {
	issueLabels,
	issues,
	labels,
	leases,
	links,
	states,
	teams,
	tombstones,
} from "./issues-sql";
import type { WriteContext } from "./issues";
import { commit } from "./receipts";
import { invalid, notFound } from "./problem";
import type { Ref, RefStatus } from "./ports";
import type {
	LinkRole,
	SyncedIssue,
	SyncedLabel,
	SyncedState,
	TeamPull,
} from "./wire";

type Db = DrizzleD1Database;

/** Past this many changed rows, a pull answers with a fresh snapshot. */
export const DELTA_LIMIT = 500;
export const SNAPSHOT_PAGE_SIZE = 500;

/** The team's version, read inside the batch that bumped it. */
export const teamVersion = (team: string) =>
	sql<number>`(SELECT version FROM teams WHERE key = ${team})`;

export const chunk = <T>(items: readonly T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let at = 0; at < items.length; at += size) {
		out.push(items.slice(at, at + size));
	}
	return out;
};

/** How long a lease lasts after its last renewal. */
export const LEASE_MS = 30 * 60 * 1000;

/** When a lease taken or renewed at `at` runs out. */
export const leaseEnd = (at: Date) =>
	new Date(at.getTime() + LEASE_MS).toISOString();

type IssueFields = Partial<
	Omit<typeof issues.$inferInsert, "id" | "team" | "number" | "version">
>;

/** An id alone requests just a version stamp. */
export type DirectIssue = string | { id: string; set: IssueFields };

/**
 * One D1 transaction for the command, its receipt and every affected team.
 * Only directly edited rows renew leases. Related rows (parents, orphaned
 * children) change what a pull displays but never extend a claim.
 */
export async function teamBatch(
	context: WriteContext,
	team: string,
	direct: readonly DirectIssue[],
	writes: readonly BatchItem<"sqlite">[],
	options: {
		related?: readonly string[];
		/** Only the team creating the issue allocates a number. */
		allocateNumber?: boolean;
		/** Lease commands already write their own expiry or remove the lease. */
		renewLeases?: boolean;
		fields?: Record<string, unknown> | SQL;
	} = {},
): Promise<{ version: number; results: unknown[] }> {
	const { db, author } = context;
	const now = context.now?.() ?? new Date();
	const edits = new Map<string, IssueFields>();
	const directIds = new Set<string>();
	for (const change of direct) {
		directIds.add(typeof change === "string" ? change : change.id);
		if (typeof change !== "string") edits.set(change.id, change.set);
	}
	// Every affected team gets a bump. Only rows without their own UPDATE
	// need a separate version stamp, even when a related issue is local.
	const affected = new Map([[team, new Set(directIds)]]);
	for (const ids of chunk([...new Set(options.related)], 50)) {
		const rows = await db
			.select({ id: issues.id, team: issues.team })
			.from(issues)
			.where(inArray(issues.id, ids));
		for (const row of rows) {
			const set = affected.get(row.team) ?? new Set<string>();
			set.add(row.id);
			affected.set(row.team, set);
		}
	}
	const bumps = [...affected.keys()].map((key) =>
		db
			.update(teams)
			.set({
				version: sql`${teams.version} + 1`,
				// Exhaustion fails the NOT NULL constraint and rolls back the batch.
				...(key === team &&
					options.allocateNumber && {
						lastNumber: sql`CASE WHEN ${teams.lastNumber} < ${Number.MAX_SAFE_INTEGER} THEN ${teams.lastNumber} + 1 END`,
					}),
			})
			.where(eq(teams.key, key))
			.returning({ version: teams.version }),
	);
	const updates = [...edits].map(([id, set]) =>
		db
			.update(issues)
			.set({ ...set, version: teamVersion(team) })
			.where(eq(issues.id, id)),
	);
	const stamps = [...affected].flatMap(([key, ids]) =>
		chunk(
			[...ids].filter((id) => !edits.has(id)),
			50,
		).map((part) =>
			db
				.update(issues)
				.set({ version: teamVersion(key) })
				.where(inArray(issues.id, part)),
		),
	);
	const renewIds = options.renewLeases === false ? [] : [...directIds];
	const renewals = chunk(renewIds, 50).map((ids) =>
		db
			.update(leases)
			.set({ expiresAt: leaseEnd(now) })
			.where(
				and(
					inArray(leases.issueId, ids),
					eq(leases.holderId, author.userId),
					eq(leases.credentialId, author.credentialId),
					gt(leases.expiresAt, now.toISOString()),
				),
			),
	);
	const fields =
		options.fields instanceof SQL
			? options.fields
			: JSON.stringify(options.fields ?? {});
	const result = sql`json_set(${fields}, '$.version', ${teamVersion(team)})`;
	const results = await commit(
		db,
		context.receipt,
		[...bumps, ...writes, ...updates, ...renewals, ...stamps],
		result,
	);
	const versions = results.slice(0, bumps.length) as { version: number }[][];
	let index = 0;
	for (const key of affected.keys()) {
		const row = versions[index++]?.[0];
		if (!row) throw notFound(`There's no team ${key}.`);
		context.onWrite(key, row.version);
	}
	return {
		version: versions[0]![0]!.version,
		results: results.slice(bumps.length, bumps.length + writes.length),
	};
}

export type { SyncedIssue, SyncedLabel, SyncedState, TeamPull } from "./wire";

export type PullOptions = {
	/** Omit for a complete snapshot. Zero opts into paging, even on fallback. */
	snapshotAfter?: number | undefined;
	now: string;
	/** Describes module refs (`github:acme/web#12`) for chips. */
	describe?: (refs: Ref[]) => Promise<RefStatus[]>;
};

/** Refs a module describes: `github:…`, `git:…`, never a URL. */
const MODULE_REF = /^[a-z][a-z0-9-]*:(?!\/\/)/;

/**
 * What a browser's cache needs to catch up from `since`. Within
 * `DELTA_LIMIT` changes it's the changed rows (open or closed) and the
 * deletions; otherwise, or with no `since`, every open issue. One round
 * trip to D1 either way, except when a delta turns out too big.
 */
export async function pullTeam(
	db: Db,
	team: string,
	since: number | null,
	options: PullOptions,
): Promise<TeamPull> {
	const after = options.snapshotAfter;
	if (
		after !== undefined &&
		(!Number.isSafeInteger(after) ||
			after < 0 ||
			(after > 0 && since !== null))
	) {
		throw invalid(
			"Start snapshot paging at 0. Omit since when following nextAfter.",
		);
	}
	const meta = [
		db
			.select({
				key: teams.key,
				name: teams.name,
				version: teams.version,
			})
			.from(teams)
			.where(eq(teams.key, team)),
		db
			.select({
				id: states.id,
				name: states.name,
				category: states.category,
				position: states.position,
				wipLimit: states.wipLimit,
			})
			.from(states)
			.where(eq(states.team, team))
			.orderBy(asc(states.position)),
		db
			.select({
				id: labels.id,
				name: labels.name,
				color: labels.color,
				description: labels.description,
			})
			.from(labels)
			.where(eq(labels.team, team))
			.orderBy(asc(labels.name)),
	] as const;

	const scope = and(
		eq(issues.team, team),
		since === null ? isNull(issues.closedAt) : gt(issues.version, since),
		after ? gt(issues.number, after) : undefined,
	)!;
	const paged = since === null && after !== undefined;
	const limit =
		since !== null
			? DELTA_LIMIT + 1
			: paged
				? SNAPSHOT_PAGE_SIZE + 1
				: undefined;
	const first = (await db.batch([
		...meta,
		...issueQueries(db, scope, options.now, limit, paged),
		...(since === null
			? []
			: [
					db
						.select({ id: tombstones.issueId })
						.from(tombstones)
						.where(
							and(
								eq(tombstones.team, team),
								gt(tombstones.version, since),
							),
						)
						.limit(DELTA_LIMIT + 1),
				]),
	] as unknown as [BatchItem<"sqlite">])) as unknown[];

	const [teamRows, stateRows, labelRows] = first as [
		{ key: string; name: string; version: number }[],
		SyncedState[],
		SyncedLabel[],
	];
	const teamRow = teamRows[0];
	if (!teamRow) throw notFound(`There's no team ${team}.`);
	const base = {
		version: teamRow.version,
		team: { key: teamRow.key, name: teamRow.name },
		states: stateRows,
		labels: labelRows,
	};

	const rows = first.slice(3, 8);
	const mode: TeamPull["mode"] = since === null ? "snapshot" : "delta";
	const deletes =
		since === null ? [] : (first[8] as { id: string }[]).map((r) => r.id);
	const tooBig =
		(rows[0] as unknown[]).length > DELTA_LIMIT ||
		deletes.length > DELTA_LIMIT;
	if (since !== null && (since > teamRow.version || tooBig)) {
		// Read the snapshot and its version in the same batch.
		return pullTeam(db, team, null, options);
	}

	const synced = assemble(rows);
	const more = paged && synced.length > SNAPSHOT_PAGE_SIZE;
	if (more) synced.pop();
	return {
		mode,
		...(more && { nextAfter: synced.at(-1)!.number }),
		...base,
		issues: synced,
		deletes,
		refs: await describeRefs(synced, options.describe),
	};
}

/** The issue rows in `scope` and what lists show with them, five queries. */
function issueQueries(
	db: Db,
	scope: SQL,
	now: string,
	limit: number | undefined,
	paged: boolean,
) {
	// All five reads must cover the same window. Issue numbers are immutable
	// and unique within a team. Oversized deltas are discarded in full.
	const order = paged ? [asc(issues.number)] : [];
	const inScope = db
		.select({ id: issues.id })
		.from(issues)
		.where(scope)
		.orderBy(...order)
		.limit(limit ?? -1);
	const child = alias(issues, "child");
	const childState = alias(states, "child_state");
	return [
		db
			.select({
				id: issues.id,
				number: issues.number,
				title: issues.title,
				stateId: issues.stateId,
				priority: issues.priority,
				assigneeId: issues.assigneeId,
				creatorId: issues.creatorId,
				agentReady: issues.agentReady,
				parentId: issues.parentId,
				projectId: issues.projectId,
				startDate: issues.startDate,
				dueDate: issues.dueDate,
				position: issues.position,
				stateChangedAt: issues.stateChangedAt,
				createdAt: issues.createdAt,
				updatedAt: issues.updatedAt,
				closedAt: issues.closedAt,
				version: issues.version,
			})
			.from(issues)
			.where(scope)
			.orderBy(...order)
			.limit(limit ?? -1),
		db
			.select({
				issueId: issueLabels.issueId,
				labelId: issueLabels.labelId,
			})
			.from(issueLabels)
			.where(inArray(issueLabels.issueId, inScope)),
		db
			.select({
				issueId: links.issueId,
				target: links.target,
				role: links.role,
			})
			.from(links)
			.where(inArray(links.issueId, inScope)),
		db
			.select({
				issueId: leases.issueId,
				holderId: leases.holderId,
				label: leases.label,
				expiresAt: leases.expiresAt,
			})
			.from(leases)
			.where(
				and(
					inArray(leases.issueId, inScope),
					gt(leases.expiresAt, now),
				),
			),
		db
			.select({
				parentId: child.parentId,
				total: sql<number>`count(*)`,
				done: sql<number>`sum(case when ${childState.category} = 'done' then 1 else 0 end)`,
			})
			.from(child)
			.innerJoin(childState, eq(childState.id, child.stateId))
			.where(
				and(
					inArray(child.parentId, inScope),
					ne(childState.category, "canceled"),
				),
			)
			.groupBy(child.parentId),
	] as const;
}

type IssueRow = Omit<SyncedIssue, "labelIds" | "links" | "lease" | "subIssues">;

function assemble(rows: unknown[]): SyncedIssue[] {
	const [issueRows, labelRows, linkRows, leaseRows, childRows] = rows as [
		IssueRow[],
		{ issueId: string; labelId: string }[],
		{ issueId: string; target: string; role: LinkRole }[],
		{
			issueId: string;
			holderId: string;
			label: string | null;
			expiresAt: string;
		}[],
		{ parentId: string; total: number; done: number | null }[],
	];
	const group = <T extends { issueId: string }, V>(
		list: T[],
		value: (row: T) => V,
	) => {
		const map = new Map<string, V[]>();
		for (const row of list) {
			const entry = map.get(row.issueId);
			if (entry) entry.push(value(row));
			else map.set(row.issueId, [value(row)]);
		}
		return map;
	};
	const labelsOf = group(labelRows, (row) => row.labelId);
	const linksOf = group(linkRows, ({ target, role }) => ({ target, role }));
	const leaseOf = new Map(
		leaseRows.map(({ issueId, ...lease }) => [issueId, lease]),
	);
	const childrenOf = new Map(
		childRows.map((row) => [
			row.parentId,
			{ done: Number(row.done ?? 0), total: Number(row.total) },
		]),
	);
	return issueRows.map((row) => ({
		...row,
		agentReady: Boolean(row.agentReady),
		labelIds: labelsOf.get(row.id) ?? [],
		links: linksOf.get(row.id) ?? [],
		lease: leaseOf.get(row.id) ?? null,
		subIssues: childrenOf.get(row.id) ?? { done: 0, total: 0 },
	}));
}

async function describeRefs(
	synced: SyncedIssue[],
	describe: PullOptions["describe"],
): Promise<RefStatus[]> {
	if (!describe) return [];
	const refs = new Set<Ref>();
	for (const issue of synced) {
		for (const link of issue.links) {
			if (MODULE_REF.test(link.target)) refs.add(link.target as Ref);
		}
	}
	if (refs.size === 0) return [];
	try {
		return await describe([...refs]);
	} catch (error) {
		// Chips are a nicety: a module's outage mustn't fail the pull.
		console.error("describing refs failed", error);
		return [];
	}
}
