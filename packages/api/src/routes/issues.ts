import { Detail, History, Summaries } from "./responses";
import { Elysia, t } from "elysia";
import type { IssueInput, IssuePatch } from "@bolt-issues/core/issues";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import {
	Day,
	Id,
	IssueKey,
	Priority,
	TeamKey,
	Version,
	VersionField,
} from "./schemas";

const op = operations("issues");

const fields = {
	body: t.Optional(
		t.String({ maxLength: 100_000, description: "Markdown." }),
	),
	stateId: t.Optional(Id),
	priority: t.Optional(Priority),
	assigneeId: t.Optional(t.Union([Id, t.Null()])),
	labelIds: t.Optional(t.Array(Id)),
	parentKey: t.Optional(t.Union([IssueKey, t.Null()])),
	projectId: t.Optional(t.Union([Id, t.Null()])),
	startDate: t.Optional(t.Union([Day, t.Null()])),
	dueDate: t.Optional(t.Union([Day, t.Null()])),
	agentReady: t.Optional(
		t.Boolean({
			description: "Ready for an agent to pick up without asking anyone.",
		}),
	),
};

const Title = t.String({ minLength: 1, maxLength: 300 });

/** Drops keys whose value is undefined, for exact optional types. */
const defined = <T extends object>(value: T) =>
	Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined),
	) as T;

export const issueRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia({ prefix: "/issues" })
		.use(auth)
		.get(
			"/",
			{
				...op({
					id: "listIssues",
					summary: "Find issues to work on",
					description:
						"Compact issue rows across teams, most urgent first " +
						"(priority 0, none, last), then most recently updated. " +
						"Open issues only unless `closed` is true, which also " +
						"includes closed ones. Filter by team, state (a category " +
						"like started, or a state id), assignee, label, " +
						"`agentReady: true` for work an agent can pick up, and a " +
						"case-insensitive title search. Page with limit/offset. " +
						"Call getIssue for one issue in full.",
					permission: "issues.read",
					agent: "read",
				}),
				query: t.Object({
					team: t.Optional(TeamKey),
					state: t.Optional(
						t.String({
							minLength: 1,
							maxLength: 64,
							description:
								"A state category (backlog, unstarted, started, " +
								"review, done, canceled) or a state id.",
						}),
					),
					assigneeId: t.Optional(Id),
					labelId: t.Optional(Id),
					agentReady: t.Optional(
						t.Boolean({
							description:
								"True lists only issues ready for an agent to pick up.",
						}),
					),
					search: t.Optional(
						t.String({
							maxLength: 200,
							description: "Case-insensitive title match.",
						}),
					),
					closed: t.Optional(
						t.Boolean({
							description:
								"True includes closed issues as well as open ones.",
						}),
					),
					limit: t.Optional(
						t.Integer({ minimum: 1, maximum: 200, default: 50 }),
					),
					offset: t.Optional(t.Integer({ minimum: 0, default: 0 })),
				}),
				response: Summaries,
			},
			({ query, actor, request }) =>
				issuesFor(services, actor, request).listIssues(defined(query)),
		)
		.get(
			"/:key",
			{
				...op({
					id: "getIssue",
					summary: "Get an issue in full",
					description:
						"Everything the issue page shows: the issue's fields and " +
						"body, its ordered criteria, links out and incoming, its " +
						"lease, its parent and sub-issues, and its 50 newest " +
						"history events. Pass nextBefore to listIssueHistory for older " +
						"events. Comments come from listComments. To " +
						"just find work, use listIssues instead.",
					permission: "issues.read",
					agent: "read",
				}),
				params: t.Object({ key: IssueKey }),
				response: Detail,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).getIssue(params.key),
		)
		.get(
			"/:key/history",
			{
				...op({
					id: "listIssueHistory",
					summary: "Read an issue's history",
					description:
						"Returns up to 50 events, newest first. Pass nextBefore from " +
						"getIssue or this response as before to read older events. " +
						"Stop when nextBefore is absent.",
					permission: "issues.read",
					agent: "read",
				}),
				params: t.Object({ key: IssueKey }),
				query: t.Object({ before: t.Optional(Id) }),
				response: History,
			},
			({ params, query, actor, request }) =>
				issuesFor(services, actor, request).listIssueHistory(
					params.key,
					query.before,
				),
		)
		.post(
			"/",
			{
				headers: mutationHeaders,
				...op({
					id: "createIssue",
					summary: "Create an issue",
					description:
						"Creates an issue in a team. It starts in the team's first " +
						"Todo-like state unless you pass `stateId`. Pass `criteria` " +
						"to say what done means; set `agentReady` when an agent " +
						"could finish it without asking anyone.",
					permission: "issues.write",
					agent: "write",
				}),
				body: t.Object({
					team: TeamKey,
					title: Title,
					...fields,
					criteria: t.Optional(
						t.Array(t.String({ minLength: 1, maxLength: 500 }), {
							description: "Acceptance criteria, in order.",
						}),
					),
				}),
				response: t.Object({
					id: Id,
					key: IssueKey,
					version: VersionField,
				}),
			},
			({ body, actor, request }) =>
				issuesFor(services, actor, request).createIssue(
					defined(body) as IssueInput,
				),
		)
		.patch(
			"/:key",
			{
				headers: mutationHeaders,
				...op({
					id: "updateIssue",
					summary: "Change an issue",
					description:
						"Changes the fields you pass and leaves the rest. " +
						"`labelIds` replaces the labels; `null` clears a field. " +
						"Every change is recorded in the issue's history.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({
					title: t.Optional(Title),
					...fields,
					position: t.Optional(t.Union([t.Number(), t.Null()])),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).updateIssue(
					params.key,
					defined(body) as IssuePatch,
				),
		)
		.delete(
			"/:key",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteIssue",
					summary: "Delete an issue",
					description:
						"Deletes an issue with its comments, criteria and history. " +
						"Its sub-issues stay, without a parent. This can't be " +
						"undone: prefer moving it to a canceled state.",
					permission: "issues.write",
					agent: "destructive",
				}),
				params: t.Object({ key: IssueKey }),
				response: Version,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).deleteIssue(params.key),
		);
