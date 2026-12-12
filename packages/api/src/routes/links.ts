import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { IssueKey, Version } from "./schemas";

const op = operations("links");

const Target = t.String({
	minLength: 1,
	maxLength: 2048,
	description:
		"An issue key like WEB-12, an http:// or https:// URL, or a module " +
		"ref like github:acme/web#12.",
});

const Role = t.Union([
	t.Literal("fixes"),
	t.Literal("mentions"),
	t.Literal("blocks"),
	t.Literal("blocked_by"),
	t.Literal("related"),
	t.Literal("duplicate_of"),
]);

export const linkRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.post(
			"/issues/:key/links",
			{
				headers: mutationHeaders,
				...op({
					id: "linkIssue",
					summary: "Link an issue to something it relates to",
					description:
						"Links an issue to an issue key (which must exist, and " +
						"can't be the issue itself), a URL, or a module ref such " +
						"as github:acme/web#12. `role` says how (default related). " +
						"Linking to a target it already links to updates the role. " +
						"Remove a link with unlinkIssue; see both directions with " +
						"getIssue.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({
					target: Target,
					role: t.Optional(Role),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).linkIssue(params.key, body),
		)
		.delete(
			"/issues/:key/links",
			{
				headers: mutationHeaders,
				...op({
					id: "unlinkIssue",
					summary: "Remove an issue's link",
					description:
						"Removes the issue's link to `target`, given exactly as " +
						"linkIssue stored it (issue keys are upper-case). 404 when " +
						"there is no such link. The target itself is untouched.",
					permission: "issues.write",
					agent: "destructive",
				}),
				params: t.Object({ key: IssueKey }),
				query: t.Object({ target: Target }),
				response: Version,
			},
			({ params, query, actor, request }) =>
				issuesFor(services, actor, request).unlinkIssue(
					params.key,
					query.target,
				),
		);
