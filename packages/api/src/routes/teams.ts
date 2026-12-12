import { Teams } from "./responses";
import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { TeamKey, VersionField } from "./schemas";

const op = operations("teams");

export const teamRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia({ prefix: "/teams" })
		.use(auth)
		.get(
			"/",
			{
				...op({
					id: "listTeams",
					summary: "List teams",
					description:
						"Every team, by key. Issue keys start with their team's key " +
						"(WEB-12 is in WEB). Set overview=true to include open counts by status, agent readiness and assignment to you.",
					permission: "issues.read",
					agent: "read",
				}),
				query: t.Object({ overview: t.Optional(t.Boolean()) }),
				response: Teams,
			},
			({ actor, request, query }) =>
				issuesFor(services, actor, request).listTeams(query),
		)
		.post(
			"/",
			{
				headers: mutationHeaders,
				...op({
					id: "createTeam",
					summary: "Create a team",
					description:
						"Creates a team with the default workflow: Backlog, Todo, In " +
						"Progress, In Review, Done and Canceled.",
					permission: "teams.admin",
					agent: "write",
				}),
				body: t.Object({
					key: TeamKey,
					name: t.String({ minLength: 1, maxLength: 80 }),
				}),
				response: t.Object({ key: TeamKey, version: VersionField }),
			},
			({ body, actor, request }) =>
				issuesFor(services, actor, request).createTeam(body),
		);
