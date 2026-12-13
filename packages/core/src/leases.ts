import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	event,
	issueByKey,
	moveTo,
	stateIn,
	type WriteContext,
	type Written,
} from "./issues";
import { issues, leases, states, teams } from "./issues-sql";
import { conflict, invalid, Problem } from "./problem";
import { guard, staleWrite } from "./receipts";
import { statesOfTeam } from "./states";
import { leaseEnd, teamBatch, type DirectIssue } from "./sync";

type Db = DrizzleD1Database;
type IssueRow = typeof issues.$inferSelect;

export type Leased = {
	key: string;
	expiresAt: string;
	/** True when the caller already held it and this only renewed it. */
	renewed: boolean;
} & Written;

/**
 * Leases an issue to the caller's credential for `LEASE_MS`, assigns it to
 * them, and moves it from backlog or unstarted to the team's first started
 * state. Claiming an issue the same credential holds renews the lease, so
 * a retry is harmless. Any write through that credential to the issue
 * renews it too, and is recorded with the lease's label.
 */
export async function claimIssue(
	context: WriteContext,
	key: string,
	input: { label?: string | null } = {},
): Promise<Leased> {
	const issue = await issueByKey(context.db, key);
	return claim(context, issue, cleanLabel(input.label));
}

// The preflight reads are outside D1's batch. Validate the observed issue
// and lease inside it, before touching history, expiry or assignments.
function unchanged(
	db: Db,
	issue: IssueRow,
	lease: typeof leases.$inferSelect | undefined,
) {
	const current = sql`EXISTS (SELECT 1 FROM issues WHERE id = ${issue.id} AND version = ${issue.version})`;
	const sameLease = lease
		? sql`EXISTS (SELECT 1 FROM leases WHERE issue_id = ${issue.id} AND credential_id = ${lease.credentialId} AND holder_id = ${lease.holderId} AND claimed_at = ${lease.claimedAt} AND expires_at = ${lease.expiresAt})`
		: sql`NOT EXISTS (SELECT 1 FROM leases WHERE issue_id = ${issue.id})`;
	return guard(db, sql`${current} AND ${sameLease}`);
}

async function claim(
	unpinned: WriteContext,
	issue: IssueRow,
	label: string | null,
	includeTitle = false,
): Promise<Leased> {
	const [context, now] = pinned(unpinned);
	const { db, author } = context;
	const key = `${issue.team}-${issue.number}`;
	const at = now.toISOString();
	const [teamStates, existing] = await Promise.all([
		statesOfTeam(db, issue.team),
		leaseOf(db, issue.id),
	]);
	const current = stateIn(teamStates, issue.stateId, issue.team);
	if (current.category === "done" || current.category === "canceled") {
		throw conflict(
			`${key} is ${current.name}. Move it back to an open state ` +
				`before claiming it.`,
		);
	}
	const expiresAt = leaseEnd(now);
	const renewed = !!existing && existing.expiresAt > at;
	if (
		renewed &&
		(existing.credentialId !== author.credentialId ||
			existing.holderId !== author.userId)
	) {
		throw new LeaseHeld(key, existing, "claim");
	}

	const writes = unchanged(db, issue, existing);
	let direct: DirectIssue = issue.id;
	if (renewed) {
		writes.push(
			db
				.update(leases)
				.set({
					label: label ?? existing.label,
					via: author.via,
					expiresAt,
				})
				.where(eq(leases.issueId, issue.id)),
		);
	} else {
		if (existing)
			writes.push(db.delete(leases).where(eq(leases.issueId, issue.id)));
		writes.push(
			db.insert(leases).values({
				issueId: issue.id,
				credentialId: author.credentialId,
				holderId: author.userId,
				label: label ?? author.label ?? null,
				via: author.via,
				previousStateId: existing?.previousStateId ?? issue.stateId,
				claimedAt: at,
				expiresAt,
			}),
		);
		const set: Partial<typeof issues.$inferInsert> = {};
		const changes: Record<string, { from: unknown; to: unknown }> = {};
		if (issue.assigneeId !== author.userId) {
			set.assigneeId = author.userId;
			changes.assigneeId = { from: issue.assigneeId, to: author.userId };
		}
		const started = teamStates.find((s) => s.category === "started");
		if (
			started &&
			(current.category === "backlog" || current.category === "unstarted")
		) {
			Object.assign(set, moveTo(issue, started, at));
			changes.stateId = { from: issue.stateId, to: started.id };
		}
		writes.push(event(db, context, issue.id, "claimed", { expiresAt }, at));
		if (Object.keys(changes).length > 0) {
			set.updatedAt = at;
			direct = { id: issue.id, set };
			writes.push(event(db, context, issue.id, "updated", changes, at));
		}
	}
	// A renewal still bumps the version: the lease's expiry is synced.
	try {
		const { version } = await teamBatch(
			context,
			issue.team,
			[direct],
			writes,
			{
				renewLeases: false,
				fields: {
					key,
					expiresAt,
					renewed,
					...(includeTitle && { title: issue.title }),
				},
			},
		);
		return { key, expiresAt, renewed, version };
	} catch (error) {
		// Only translate contention on this lease. Other failures (for
		// example a failed history insert) must reach the host unchanged.
		if (!staleWrite(error) && !leaseCollision(error)) throw error;
		const winner = await leaseOf(db, issue.id);
		if (
			winner &&
			(winner.credentialId !== author.credentialId ||
				winner.holderId !== author.userId)
		) {
			throw new LeaseHeld(key, winner, "claim");
		}
		if (
			winner &&
			winner.holderId === author.userId &&
			winner.expiresAt > at
		) {
			// A concurrent identical claim already acquired the lease.
			return {
				key,
				expiresAt: winner.expiresAt,
				renewed: true,
				version: await versionOf(db, issue.team),
			};
		}
		throw conflict(`${key}'s lease just changed. Try again.`);
	}
}

/**
 * Ends the lease on an issue and, with `stateId`, moves it there. The
 * credential holding it, the person it acts for, or a team admin (`force`)
 * may release it. Releasing an issue nobody holds only moves it.
 */
export async function releaseIssue(
	unpinned: WriteContext,
	key: string,
	input: { stateId?: string; force?: boolean } = {},
): Promise<Written> {
	const [context, now] = pinned(unpinned);
	const { db, author } = context;
	const at = now.toISOString();
	const issue = await issueByKey(db, key);
	const lease = await leaseOf(db, issue.id);
	const live = lease && lease.expiresAt > at;
	if (live && lease.holderId !== author.userId && !input.force) {
		throw new LeaseHeld(key.toUpperCase(), lease, "release");
	}
	const writes: BatchItem<"sqlite">[] = [];
	if (lease) {
		// The event goes first, while the lease still names its label.
		writes.push(
			event(
				db,
				context,
				issue.id,
				"released",
				{ label: lease.label },
				at,
			),
			db.delete(leases).where(eq(leases.issueId, issue.id)),
		);
	}
	let direct: DirectIssue = issue.id;
	if (input.stateId !== undefined && input.stateId !== issue.stateId) {
		const teamStates = await statesOfTeam(db, issue.team);
		const state = stateIn(teamStates, input.stateId, issue.team);
		direct = {
			id: issue.id,
			set: { ...moveTo(issue, state, at), updatedAt: at },
		};
		writes.push(
			event(
				db,
				context,
				issue.id,
				"updated",
				{ stateId: { from: issue.stateId, to: state.id } },
				at,
			),
		);
	}
	if (writes.length === 0)
		return { version: await versionOf(db, issue.team) };
	try {
		const { version } = await teamBatch(
			context,
			issue.team,
			[direct],
			[...unchanged(db, issue, lease), ...writes],
			{
				renewLeases: false,
				related:
					input.stateId && issue.parentId ? [issue.parentId] : [],
			},
		);
		return { version };
	} catch (error) {
		if (staleWrite(error))
			throw conflict(
				`${key}'s lease or state changed. Read the issue and retry.`,
			);
		throw error;
	}
}

/**
 * Claims the most urgent agent-ready issue in a team that nobody holds:
 * unstarted states before backlog, then by priority (urgent first, none
 * last), then oldest. Null when there's none.
 */
export async function nextIssue(
	context: WriteContext,
	team: string,
	input: { label?: string | null } = {},
): Promise<(Leased & { title: string }) | null> {
	const { db } = context;
	const key = team.toUpperCase();
	const label = cleanLabel(input.label);
	for (;;) {
		const at = (context.now?.() ?? new Date()).toISOString();
		const [candidate] = await db
			.select({ issue: issues })
			.from(issues)
			.innerJoin(states, eq(states.id, issues.stateId))
			.where(
				and(
					eq(issues.team, key),
					eq(issues.agentReady, true),
					isNull(issues.closedAt),
					inArray(states.category, ["unstarted", "backlog"]),
					sql`NOT EXISTS (SELECT 1 FROM ${leases} WHERE ${leases.issueId} = ${issues.id} AND ${leases.expiresAt} > ${at})`,
				),
			)
			.orderBy(
				sql`CASE ${states.category} WHEN 'unstarted' THEN 0 ELSE 1 END`,
				sql`CASE ${issues.priority} WHEN 0 THEN 5 ELSE ${issues.priority} END`,
				asc(issues.createdAt),
				asc(issues.number),
			)
			.limit(1);
		if (!candidate) return null;
		const { issue } = candidate;
		try {
			return {
				...(await claim(context, issue, label, true)),
				title: issue.title,
			};
		} catch (error) {
			// A competing claim took this row. Re-read the queue in priority
			// order. Other errors, including unrelated conflicts, must surface.
			if (!(error instanceof LeaseHeld)) throw error;
		}
	}
}

/**
 * Ends leases that ran out, up to `limit` a run. An issue its claim
 * started goes back to the state it came from, unless a person moved it
 * since or something links to it as `fixes` (a pull request is open).
 * Writes as `context.author`, normally the system.
 */
export async function expireLeases(
	unpinned: WriteContext,
	{ limit = 100 } = {},
): Promise<{ expired: number }> {
	const [context, now] = pinned(unpinned);
	const { db } = context;
	const at = now.toISOString();
	// Read candidates without deleting them. The guarded deletion and all
	// consequences commit together. A racing renewal invalidates the batch.
	const rows = await db
		.select({
			issue: issues,
			lease: leases,
			category: states.category,
			fixed: sql<number>`EXISTS (SELECT 1 FROM links WHERE issue_id = ${issues.id} AND role = 'fixes')`,
		})
		.from(leases)
		.innerJoin(issues, eq(issues.id, leases.issueId))
		.innerJoin(states, eq(states.id, issues.stateId))
		.where(lte(leases.expiresAt, at))
		.limit(limit);
	const byTeam = new Map<
		string,
		{ writes: BatchItem<"sqlite">[]; touched: DirectIssue[] }
	>();
	for (const { issue, category, lease, fixed } of rows) {
		const batch = byTeam.get(issue.team) ?? { writes: [], touched: [] };
		byTeam.set(issue.team, batch);
		const { writes, touched } = batch;
		writes.push(
			...unchanged(db, issue, lease),
			db.delete(leases).where(eq(leases.issueId, issue.id)),
		);
		writes.push(
			event(
				db,
				context,
				issue.id,
				"lease_expired",
				{ holderId: lease.holderId, label: lease.label },
				at,
			),
		);
		const restore =
			category === "started" &&
			lease.previousStateId !== issue.stateId &&
			!fixed;
		const previous =
			restore &&
			(await statesOfTeam(db, issue.team)).find(
				(s) => s.id === lease.previousStateId,
			);
		if (!previous) {
			touched.push(issue.id);
			continue;
		}
		touched.push({
			id: issue.id,
			set: { ...moveTo(issue, previous, at), updatedAt: at },
		});
		writes.push(
			event(
				db,
				context,
				issue.id,
				"updated",
				{ stateId: { from: issue.stateId, to: previous.id } },
				at,
			),
		);
	}
	let expired = 0;
	for (const [team, { writes, touched }] of byTeam) {
		try {
			await teamBatch(context, team, touched, writes, {
				renewLeases: false,
			});
			expired += touched.length;
		} catch (error) {
			// The next scheduled pass retries still-expired candidates.
			if (!staleWrite(error)) throw error;
		}
	}
	return { expired };
}

/** The context with its clock read once, so one write has one time. */
function pinned(context: WriteContext): [WriteContext, Date] {
	const now = context.now?.() ?? new Date();
	return [{ ...context, now: () => now }, now];
}

type Holder = Pick<
	typeof leases.$inferSelect,
	"holderId" | "label" | "expiresAt"
>;

/** Safe to inspect without a directory lookup. Never expose a credential id. */
export class LeaseHeld extends Problem {
	readonly holderId: string;
	readonly label: string | null;
	readonly expiresAt: string;

	constructor(
		readonly key: string,
		holder: Holder,
		readonly action: "claim" | "release",
	) {
		super(409, leaseMessage(key, holder, action, holder.holderId));
		this.holderId = holder.holderId;
		this.label = holder.label;
		this.expiresAt = holder.expiresAt;
	}

	detail(person = this.holderId) {
		return leaseMessage(this.key, this, this.action, person);
	}
}

function leaseMessage(
	key: string,
	holder: Holder,
	action: LeaseHeld["action"],
	person: string,
) {
	const who = holder.label ? `${holder.label} (for ${person})` : person;
	const until = holder.expiresAt.slice(11, 16);
	const advice =
		action === "claim"
			? "Pick another issue or ask them to release it."
			: "Only the person it works for, or a team admin, can release it.";
	return `${key} is leased by ${who} until ${until} UTC. ${advice}`;
}

async function leaseOf(db: Db, issueId: string) {
	const [lease] = await db
		.select()
		.from(leases)
		.where(eq(leases.issueId, issueId));
	return lease;
}

function leaseCollision(error: unknown): boolean {
	for (let cause = error; cause instanceof Error; cause = cause.cause) {
		if (cause.message.includes("UNIQUE constraint failed: leases.issue_id"))
			return true;
	}
	return false;
}

async function versionOf(db: Db, team: string): Promise<number> {
	const [row] = await db
		.select({ version: teams.version })
		.from(teams)
		.where(eq(teams.key, team));
	return row!.version;
}

function cleanLabel(label: string | null | undefined): string | null {
	const clean = label?.trim() ?? "";
	if (clean.length > 80) {
		throw invalid("Keep a lease label under 80 characters.");
	}
	return clean.length > 0 ? clean : null;
}
