import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	event,
	issueByKey,
	parseKey,
	type WriteContext,
	type Written,
} from "./issues";
import { LINK_ROLES, issues, links, type LinkRole } from "./issues-sql";
import { invalid, notFound } from "./problem";
import { teamBatch } from "./sync";

type Db = DrizzleD1Database;

const MODULE_REF = /^[a-z][a-z0-9-]*:(?!\/\/)\S+$/;

/** The stored form of a link target, or why it isn't one. */
async function storedTarget(
	db: Db,
	issueId: string,
	sourceKey: string,
	raw: string,
) {
	const target = raw.trim();
	if (target.length === 0) {
		throw invalid(
			"A link needs a target: an issue key like WEB-12, an " +
				"http:// or https:// URL, or a module ref like " +
				"github:acme/web#12.",
		);
	}
	const parsed = parseKey(target);
	if (parsed) {
		const key = `${parsed.team}-${parsed.number}`;
		const found = await issueByKey(db, key);
		if (found.id === issueId) {
			throw invalid(
				`${sourceKey} can't link to itself. Link it to another ` +
					`issue, a pull request or a URL.`,
			);
		}
		return { target: key, related: [found.id] };
	}
	const lower = target.toLowerCase();
	if (lower.startsWith("http://") || lower.startsWith("https://")) {
		try {
			if (!new URL(target).hostname) throw new Error("no host");
		} catch {
			throw invalid(
				`"${target}" isn't a URL. Pass a full http:// or ` +
					`https:// URL, an issue key like WEB-12, or a module ` +
					`ref like github:acme/web#12.`,
			);
		}
		return { target, related: [] };
	}
	if (MODULE_REF.test(target)) return { target, related: [] };
	throw invalid(
		`"${target}" isn't an issue key, a URL or a module ref. Pass a ` +
			`key like WEB-12, an http:// or https:// URL, or a ref like ` +
			`github:acme/web#12.`,
	);
}

const cleanRole = (role: string | undefined): LinkRole => {
	if (role === undefined) return "related";
	if (!(LINK_ROLES as readonly string[]).includes(role)) {
		throw invalid(
			`"${role}" isn't a link role. Roles: ${LINK_ROLES.join(", ")}.`,
		);
	}
	return role as LinkRole;
};

/**
 * Links an issue to another issue, a URL or a module ref. Linking to a
 * target it already links to changes that link's role.
 */
export async function linkIssue(
	context: WriteContext,
	key: string,
	input: { target: string; role?: string },
): Promise<Written> {
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const issue = await issueByKey(db, key);
	const sourceKey = `${issue.team}-${issue.number}`;
	const { target, related } = await storedTarget(
		db,
		issue.id,
		sourceKey,
		input.target,
	);
	const role = cleanRole(input.role);
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		[
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(eq(issues.id, issue.id)),
			db
				.insert(links)
				.values({
					issueId: issue.id,
					target,
					role,
					createdBy: context.author.userId,
					createdAt: now,
				})
				.onConflictDoUpdate({
					target: [links.issueId, links.target],
					set: { role },
				}),
			event(db, context, issue.id, "linked", { target, role }, now),
		],
		{ related },
	);
	return { version };
}

/** Removes an issue's link to a target. */
export async function unlinkIssue(
	context: WriteContext,
	key: string,
	rawTarget: string,
): Promise<Written> {
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const issue = await issueByKey(db, key);
	const sourceKey = `${issue.team}-${issue.number}`;
	// No existence check here: the target issue may already be gone.
	const parsed = parseKey(rawTarget.trim());
	const target = parsed
		? `${parsed.team}-${parsed.number}`
		: rawTarget.trim();
	const [existing] = await db
		.select({ target: links.target })
		.from(links)
		.where(and(eq(links.issueId, issue.id), eq(links.target, target)));
	if (!existing) {
		throw notFound(
			`There's no link from ${sourceKey} to "${target}". Get the ` +
				`issue with getIssue to see its links.`,
		);
	}
	const related = parsed
		? (
				await db
					.select({ id: issues.id })
					.from(issues)
					.where(
						and(
							eq(issues.team, parsed.team),
							eq(issues.number, parsed.number),
						),
					)
			).map((row) => row.id)
		: [];
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		[
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(eq(issues.id, issue.id)),
			db
				.delete(links)
				.where(
					and(eq(links.issueId, issue.id), eq(links.target, target)),
				),
			event(db, context, issue.id, "unlinked", { target }, now),
		],
		{ related },
	);
	return { version };
}
