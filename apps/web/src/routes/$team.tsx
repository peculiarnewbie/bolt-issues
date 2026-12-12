import { createFileRoute, redirect } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { teamCache } from "@bolt-issues/client";
import { Workspace } from "../components/workspace";
import { requireSession } from "../session";

export const Route = createFileRoute("/$team")({
	validateSearch: (search: Record<string, unknown>): { tab?: "labels" } =>
		search.tab === "labels" ? { tab: "labels" } : {},
	loader: async ({ params, location }) => {
		const me = await requireSession(location);
		if (!me.permissions.includes("issues.read"))
			throw redirect({ to: "/" });
		const team = params.team.toUpperCase();
		await teamCache(me.id, team).loaded;
		return {
			owner: me.id,
			team,
			writable: me.permissions.includes("issues.write"),
		};
	},
	component: TeamPage,
});

function TeamPage() {
	const data = Route.useLoaderData();
	const search = Route.useSearch();
	return (
		<Show keyed when={data().team}>
			{(team) => (
				<Workspace
					team={team}
					labels={search().tab === "labels"}
					owner={data().owner}
					writable={data().writable}
				/>
			)}
		</Show>
	);
}
