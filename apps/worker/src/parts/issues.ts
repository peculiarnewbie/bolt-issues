import { CORE_PERMISSIONS } from "@bolt-issues/api";
import { issueTables } from "@bolt-issues/core";
import { createIssues } from "@bolt-issues/core/issues";
import { problem } from "../http";
import { authenticate } from "../sign-in";
import type { Part } from "../worker";

const LIVE = /^\/api\/v1\/sync\/teams\/([A-Za-z][A-Za-z0-9]*)\/live$/;
const { "people.admin": _shared, ...permissions } = CORE_PERMISSIONS;

export const issues: Part = {
	title: "Issues",
	bindings: ["SYNC_ROOM"],
	permissions,
	migrations: issueTables,

	/**
	 * The live socket is answered here rather than in Elysia, which doesn't
	 * hand WebSockets through on Workers. The checks match `op()`'s.
	 */
	async raw(services, request) {
		const room = services.env.SYNC_ROOM;
		const live = LIVE.exec(new URL(request.url).pathname);
		if (!room || !live) return null;
		if (request.headers.get("upgrade")?.toLowerCase() !== "websocket")
			return problem(426, "Open this with a WebSocket.");
		const actor = (await authenticate(services, request))?.actor;
		if (!actor) return problem(401, "Sign in, or send a token.");
		if (!actor.permissions.has("issues.read"))
			return problem(403, "This needs the issues.read permission.");
		return room.getByName(live[1]!.toUpperCase()).fetch(request);
	},

	/** Writes the Worker makes on its own. */
	cron: (services) =>
		createIssues({
			db: services.db,
			authorize: (_, permission) => permission === "teams.admin",
			onWrite: services.poke,
		})
			.forActor({
				userId: "system",
				via: "system",
				credentialId: "system",
			})
			.expireLeases(),
};
