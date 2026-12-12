import { createFileRoute, notFound, redirect } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { teamCache } from "@bolt-issues/client";
import { Issue } from "../../components/issue-detail";
import { requireSession } from "../../session";

const KEY = /^([A-Za-z][A-Za-z0-9]*)-([1-9][0-9]{0,8})$/;
export const Route = createFileRoute("/issue/$key")({
	loader: async ({ params, location }) => {
		const match = KEY.exec(params.key);
		if (!match) throw notFound();
		const me = await requireSession(location);
		if (!me.permissions.includes("issues.read"))
			throw redirect({ to: "/" });
		const team = match[1]!.toUpperCase();
		await teamCache(me.id, team).loaded;
		return {
			owner: me.id,
			team,
			number: Number(match[2]),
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
