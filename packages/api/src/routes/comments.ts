import { Comments } from "./responses";
import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { Id, IssueKey, Version, VersionField } from "./schemas";

const op = operations("comments");

const Body = t.String({
	minLength: 1,
	maxLength: 100_000,
	description: "The comment's Markdown.",
});

export const commentRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.get(
			"/issues/:key/comments",
			{
				...op({
					id: "listComments",
					summary: "List an issue's comments",
					description:
						"The issue's comments, oldest first, each with its author, " +
						"the client it came through and the agent label if one wrote " +
						"it. Add one with addComment; getIssue carries the issue " +
						"itself, its criteria and its history.",
					permission: "issues.read",
					agent: "read",
				}),
				params: t.Object({ key: IssueKey }),
				response: Comments,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).listComments(params.key),
		)
		.post(
			"/issues/:key/comments",
			{
				headers: mutationHeaders,
				...op({
					id: "addComment",
					summary: "Comment on an issue",
					description:
						"Adds a comment in your name, through this client, and " +
						"records it in the issue's history. Returns the comment's " +
						"id. Read the thread back with listComments; a note that " +
						"must be true before the issue can close belongs in its " +
						"criteria instead.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({ body: Body }),
				response: t.Object({ id: Id, version: VersionField }),
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).addComment(
					params.key,
					body,
				),
		)
		.patch(
			"/comments/:commentId",
			{
				headers: mutationHeaders,
				...op({
					id: "editComment",
					summary: "Edit a comment",
					description:
						"Replaces a comment's body and stamps it edited. Only the " +
						"comment's author can edit it; anyone else gets a 403. " +
						"Returns the team's new version.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ commentId: Id }),
				body: t.Object({ body: Body }),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).editComment(
					params.commentId,
					body,
				),
		)
		.delete(
			"/comments/:commentId",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteComment",
					summary: "Delete a comment",
					description:
						"Deletes a comment for good; the deletion stays in the " +
						"issue's history without its text. Only the comment's " +
						"author can delete it. Prefer editing it when the " +
						"correction matters more than the mistake.",
					permission: "issues.write",
					agent: "destructive",
				}),
				params: t.Object({ commentId: Id }),
				response: Version,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).deleteComment(
					params.commentId,
				),
		);
