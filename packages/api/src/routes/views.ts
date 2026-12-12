import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { TeamKey } from "./schemas";

const op = operations("views");

const View = t.Record(t.String(), t.Unknown());

const ViewResponse = t.Object({ view: t.Union([View, t.Null()]) });

export const viewRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia({ prefix: "/teams" })
		.use(auth)
		.get(
			"/:team/view",
			{
				...op({
					id: "getView",
					summary: "Your last-used list view for a team",
					description:
						"Returns your saved view of a team's list (the filters, " +
						"sort and grouping the web app last used) as `view`, or " +
						"`view: null` when you have never saved one. It is yours " +
						"alone: nobody else's view is affected.",
					permission: "issues.read",
					agent: "read",
				}),
				params: t.Object({ team: TeamKey }),
				response: ViewResponse,
			},
			async ({ params, actor, request }) => ({
				view: await issuesFor(services, actor, request).getView(
					params.team,
				),
			}),
		)
		.put(
			"/:team/view",
			{
				headers: mutationHeaders,
				...op({
					id: "saveView",
					summary: "Save your last-used list view for a team",
					description:
						"Saves your view of a team's list, replacing the last " +
						"one. It is personal UI state: no team version bump and " +
						"no poke, so other people and caches hear nothing. Read " +
						"it back with getView.",
					permission: "issues.read",
					agent: { hidden: "UI state for the web app" },
				}),
				params: t.Object({ team: TeamKey }),
				body: t.Object({ view: View }),
				response: ViewResponse,
			},
			async ({ params, body, actor, request }) => ({
				view: await issuesFor(services, actor, request).saveView(
					params.team,
					body.view,
				),
			}),
		);
