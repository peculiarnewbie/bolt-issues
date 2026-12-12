import { asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { newId } from "./ids";
import {
	authorLabel,
	event,
	issueByKey,
	type WriteContext,
	type Written,
} from "./issues";
import { comments, issues, teams } from "./issues-sql";
import { invalid, notFound, Problem } from "./problem";
import { teamBatch } from "./sync";

type Db = DrizzleD1Database;

export type Comment = {
	id: string;
	body: string;
	authorId: string;
	via: string;
	label: string | null;
	createdAt: string;
	editedAt: string | null;
};

/** The issue's comments, oldest first. */
export async function listComments(db: Db, key: string): Promise<Comment[]> {
	const issue = await issueByKey(db, key);
	return db
		.select({
			id: comments.id,
			body: comments.body,
			authorId: comments.authorId,
			via: comments.via,
			label: comments.label,
			createdAt: comments.createdAt,
			editedAt: comments.editedAt,
		})
		.from(comments)
		.where(eq(comments.issueId, issue.id))
		.orderBy(asc(comments.createdAt), asc(comments.id));
}

const cleanBody = (body: string) => {
	if (body.trim().length === 0) {
		throw invalid("A comment needs a body. Write the comment first.");
	}
	if (body.length > 100_000) {
		throw invalid("Keep a comment under 100000 characters.");
	}
	return body;
};

/** Adds a comment, attributed to the author and their client. */
export async function addComment(
	context: WriteContext,
	key: string,
	input: string | { body: string },
): Promise<{ id: string } & Written> {
	const { db } = context;
	const now = (context.now?.() ?? new Date()).toISOString();
	const issue = await issueByKey(db, key);
	const id = newId();
	const body = cleanBody(typeof input === "string" ? input : input.body);
	const { version } = await teamBatch(
		context,
		issue.team,
		[issue.id],
		[
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(eq(issues.id, issue.id)),
			db.insert(comments).values({
				id,
				issueId: issue.id,
				body,
				authorId: context.author.userId,
				via: context.author.via,
				label: authorLabel(context, issue.id, now),
				createdAt: now,
				editedAt: null,
			}),
			event(db, context, issue.id, "commented", { commentId: id }, now),
		],
		{ fields: { id } },
	);
	return { id, version };
}

async function commentById(db: Db, id: string) {
	const [comment] = await db
		.select()
		.from(comments)
		.where(eq(comments.id, id));
	if (!comment) {
		throw notFound(
			`There's no comment ${id}. Get the issue with getIssue to see ` +
				`its comments.`,
		);
	}
	return comment;
}

const issueOfComment = async (db: Db, commentId: string) => {
	const comment = await commentById(db, commentId);
	const [issue] = await db
		.select()
		.from(issues)
		.where(eq(issues.id, comment.issueId));
	if (!issue) throw notFound(`There's no issue for comment ${commentId}.`);
	return { comment, issue };
};

/** Changes a comment's body. Only its author may edit it. */
export async function editComment(
	context: WriteContext,
	commentId: string,
	input: string | { body: string },
): Promise<Written> {
	const { db } = context;
	const { comment, issue } = await issueOfComment(db, commentId);
	if (comment.authorId !== context.author.userId) {
		throw new Problem(403, "Only the comment's author can edit it.");
	}
	const body = cleanBody(typeof input === "string" ? input : input.body);
	if (body === comment.body) {
		const [team] = await db
			.select({ version: teams.version })
			.from(teams)
			.where(eq(teams.key, issue.team));
		return { version: team!.version };
	}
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
			db
				.update(comments)
				.set({ body, editedAt: now })
				.where(eq(comments.id, comment.id)),
			event(db, context, issue.id, "comment_edited", { commentId }, now),
		],
	);
	return { version };
}

/** Deletes a comment. Only its author may delete it. */
export async function deleteComment(
	context: WriteContext,
	commentId: string,
): Promise<Written> {
	const { db } = context;
	const { comment, issue } = await issueOfComment(db, commentId);
	if (comment.authorId !== context.author.userId) {
		throw new Problem(403, "Only the comment's author can delete it.");
	}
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
			db.delete(comments).where(eq(comments.id, comment.id)),
			event(db, context, issue.id, "comment_deleted", { commentId }, now),
		],
	);
	return { version };
}
