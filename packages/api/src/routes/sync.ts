import { Pull } from "./responses";
import { issuesFor } from "./context";
import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { operations } from "../op";
import { TeamKey } from "./schemas";

const op = operations("sync");

/** The pull behind every browser cache: §5.2 of the architecture. */
export const syncRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia({ prefix: "/sync" }).use(auth).get(
		"/teams/:team",
		{
			...op({
				id: "pullTeam",
				summary: "Catch up on a team's issues",
				description:
					"Returns what changed in a team since `since`, a version from " +
					"an earlier pull or write. Without `since`, or when too much " +
					"changed, it returns every open issue (`mode: snapshot`). Built " +
					"for caches: agents usually want listIssues instead.",
				permission: "issues.read",
				agent: "read",
			}),
			params: t.Object({ team: TeamKey }),
			query: t.Object({
				since: t.Optional(t.Integer({ minimum: 0 })),
			}),
			response: Pull,
		},
		({ params, query, actor, request }) =>
			issuesFor(services, actor, request).pullTeam(
				params.team,
				query.since ?? null,
			),
	);
