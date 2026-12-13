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
					"changed, it returns every open issue by default. For paged " +
					"snapshots start with snapshotAfter=0, then pass nextAfter " +
					"as snapshotAfter without since until nextAfter is absent. " +
					"Combine all pages and catch up from the first page's version. " +
					"Use listIssues to search for work.",
				permission: "issues.read",
				agent: "read",
			}),
			params: t.Object({ team: TeamKey }),
			query: t.Object({
				since: t.Optional(t.Integer({ minimum: 0 })),
				snapshotAfter: t.Optional(t.Integer({ minimum: 0 })),
			}),
			response: Pull,
		},
		({ params, query, actor, request }) =>
			issuesFor(services, actor, request).pullTeam(
				params.team,
				query.since ?? null,
				query.snapshotAfter,
			),
	);
