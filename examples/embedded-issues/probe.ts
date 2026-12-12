// Local acceptance test only. Each run gets a new disposable D1 binding.
import { createIssueCache } from "@bolt-issues/client/cache";
import { LeaseHeld, Problem } from "@bolt-issues/core/issues";
import { install, issuesFor } from "./host";

export default {
	async fetch(_request, { ISSUES }) {
		await install(ISSUES);
		const session = {
			person: "jane",
			grant: "browser-1",
			client: "browser",
			role: "owner",
			label: "Jane",
		} as const;
		const owner = issuesFor(ISSUES, session);
		const agent = (grant: string) =>
			issuesFor(ISSUES, {
				...session,
				grant,
				client: "agent",
				role: "editor",
				label: "Build agent",
			});
		const viewer = issuesFor(ISSUES, {
			...session,
			grant: "read-1",
			role: "viewer",
		});

		await owner.createTeam({ key: "WEB", name: "Web" });
		const { id, key, version } = await owner.createIssue({
			team: "WEB",
			title: "Fix navigation",
		});
		const cache = createIssueCache();
		cache.apply(await viewer.pullTeam("WEB"));
		const pending = cache.begin(id, { title: "Draft" });
		const workers = [agent("agent-1"), agent("agent-2")];
		const results = await Promise.allSettled(
			workers.map((client) => client.claimIssue(key)),
		);
		const index = results.findIndex(
			(result) => result.status === "fulfilled",
		);
		const conflict = results.find((result) => result.status === "rejected");
		if (index < 0 || !(conflict?.reason instanceof LeaseHeld)) {
			throw new Error(
				"Expected a successful claim and a LeaseHeld conflict",
				{ cause: conflict?.reason },
			);
		}
		const worker = workers[index]!;
		await worker.addComment(key, "On it");
		await owner.updateIssue(key, { title: "Server", priority: 2 });
		const delta = await viewer.pullTeam("WEB", version);
		cache.apply(delta);
		const draft = cache.visible(id);
		pending.reject();
		const [comment] = await viewer.listComments(key);
		try {
			await viewer.releaseIssue(key);
			throw new Error("A viewer released a lease");
		} catch (error) {
			if (!(error instanceof Problem && error.status === 403))
				throw error;
		}
		await worker.releaseIssue(key);
		const issue = await owner.getIssue(key);
		const { results: extra } = await ISSUES.prepare(
			"SELECT name FROM sqlite_schema WHERE name IN ('users', 'events', 'event_cursors')",
		).all();
		return Response.json({
			key,
			conflict: conflict.reason.holderId,
			mode: delta.mode,
			claimedBy: delta.issues[0]?.lease?.label,
			commentBy: comment?.label,
			released: issue.lease === null,
			version: issue.version,
			extra,
			draft: draft?.title,
			priority: draft?.priority,
			confirmed: cache.confirmed.issues.get(id)?.title,
			restored: cache.visible(id)?.title,
		});
	},
} satisfies ExportedHandler<{ ISSUES: D1Database }>;
