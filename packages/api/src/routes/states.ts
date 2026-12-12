import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { Id, TeamKey, Version, VersionField } from "./schemas";

const op = operations("states");

const Name = t.String({
	minLength: 1,
	maxLength: 80,
	description: "The state's name, unique in the team.",
});

const Category = t.Union([
	t.Literal("backlog"),
	t.Literal("unstarted"),
	t.Literal("started"),
	t.Literal("review"),
	t.Literal("done"),
	t.Literal("canceled"),
]);

const WipLimit = t.Integer({
	minimum: 0,
	description: "The most issues wanted in this state at once.",
});

/** Drops keys whose value is undefined, for exact optional types. */
const defined = <T extends object>(value: T) =>
	Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined),
	) as T;

export const stateRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.post(
			"/teams/:team/states",
			{
				headers: mutationHeaders,
				...op({
					id: "createState",
					summary: "Create a workflow state",
					description:
						"Creates a state in a team, positioned after the last " +
						"state of the same category, so categories stay in the " +
						"order backlog, unstarted, started, review, done, " +
						"canceled. Automation speaks categories; the name is " +
						"yours. Returns the state's id.",
					permission: "teams.admin",
					agent: "write",
				}),
				params: t.Object({ team: TeamKey }),
				body: t.Object({
					name: Name,
					category: Category,
					wipLimit: t.Optional(t.Union([WipLimit, t.Null()])),
				}),
				response: t.Object({ id: Id, version: VersionField }),
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).createState(
					params.team,
					defined(body),
				),
		)
		.patch(
			"/states/:stateId",
			{
				headers: mutationHeaders,
				...op({
					id: "updateState",
					summary: "Change a workflow state",
					description:
						"Changes a state's name, wip limit and/or board position " +
						"(`position` is its 0-based place among the team's " +
						"states) and leaves the rest. A category can't change " +
						"here: create a new state in the wanted category and " +
						"move the issues with deleteState's moveTo (or " +
						"updateIssue).",
					permission: "teams.admin",
					agent: "write",
				}),
				params: t.Object({ stateId: Id }),
				body: t.Object({
					name: t.Optional(Name),
					wipLimit: t.Optional(t.Union([WipLimit, t.Null()])),
					position: t.Optional(
						t.Integer({
							minimum: 0,
							description: "0-based board position.",
						}),
					),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).updateState(
					params.stateId,
					defined(body),
				),
		)
		.delete(
			"/states/:stateId",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteState",
					summary: "Delete a workflow state",
					description:
						"Deletes a state. While issues are in it, `moveTo` (a " +
						"state id in the same team) is required and moves them " +
						"there, closing or reopening them as the destination " +
						"does. A team keeps at least one open and one closed " +
						"state, so its last of either kind can't be deleted.",
					permission: "teams.admin",
					agent: "destructive",
				}),
				params: t.Object({ stateId: Id }),
				query: t.Object({ moveTo: t.Optional(Id) }),
				response: Version,
			},
			({ params, query, actor, request }) =>
				issuesFor(services, actor, request).deleteState(
					params.stateId,
					query.moveTo,
				),
		);
