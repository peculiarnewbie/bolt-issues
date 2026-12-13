import { parseKey } from "@bolt-issues/core/wire";
import { createFileRoute, notFound, redirect } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { teamCache } from "@bolt-issues/client";
import { Issue } from "../../components/issue-detail";
import { requireSession } from "../../session";

export const Route = createFileRoute("/issue/$key")({
	loader: async ({ params, location }) => {
		const match = parseKey(params.key);
		if (!match) throw notFound();
		const me = await requireSession(location);
		if (!me.permissions.includes("issues.read"))
			throw redirect({ to: "/" });
		const { team, number } = match;
		await teamCache(me.id, team).loaded;
		return {
			owner: me.id,
			team,
			number,
			writable: me.permissions.includes("issues.write"),
		};
	},
	component: IssuePage,
});

function IssuePage() {
	const data = Route.useLoaderData();
	return (
		<Show keyed when={data().team + "-" + data().number}>
			{(key) => <Issue issueKey={key} {...data()} />}
		</Show>
	);
}
