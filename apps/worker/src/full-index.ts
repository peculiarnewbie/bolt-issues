import { authenticate, checkSignIn } from "./sign-in";
import { env, waitUntil } from "cloudflare:workers";
import {
	drain,
	issueTables,
	migrate,
	sharedMigrations,
} from "@bolt-issues/core";
import { createIssues } from "@bolt-issues/core/issues";
import { authMigrations } from "@bolt-issues/auth";
import { gitMigrations, GitService } from "@bolt-issues/git";
import { app } from "./full-app";
import { filterOpenApiSpec, handleGitRawRequest } from "./git-http";
import { startServices } from "./services";

export { SyncRoom } from "./sync-room";
export type { FullApp as App } from "./full-app";

const services = startServices(env, waitUntil);
const issuesEnabled = !!env.SYNC_ROOM;
const gitEnabled = !!env.ARTIFACTS;
const MIGRATIONS = [
	...sharedMigrations,
	...authMigrations,
	...(issuesEnabled ? issueTables : []),
	...(gitEnabled ? gitMigrations : []),
];
if (!issuesEnabled) {
	console.error(
		"Issues is disabled. Restore the missing SYNC_ROOM binding and redeploy.",
	);
}
if (!gitEnabled) {
	console.error(
		"Git hosting is disabled. Restore the missing ARTIFACTS binding and redeploy.",
	);
}

const system =
	issuesEnabled &&
	env.DB &&
	createIssues({
		db: services.db,
		authorize: (_, permission) => permission === "teams.admin",
		onWrite: services.poke,
	}).forActor({ userId: "system", via: "system", credentialId: "system" });

const LIVE = /^\/api\/v1\/sync\/teams\/([A-Za-z][A-Za-z0-9]*)\/live$/;
const GIT_V1 = /^\/api\/v1\/(?:repos|pulls)(?:\/|$)/;

const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{ status, headers: { "content-type": "application/problem+json" } },
	);

export default {
	async fetch(request) {
		if (!env.DB)
			return problem(503, "Restore the DB binding and redeploy.");
		await migrate(services.env.DB, MIGRATIONS);
		const denied = await checkSignIn(services, request);
		if (denied) return denied;

		const raw = await handleGitRawRequest(services, request);
		if (raw) return raw;

		const path = new URL(request.url).pathname;
		if (path === "/openapi.json" && (!issuesEnabled || !gitEnabled)) {
			const disabled: string[] = [
				...(!issuesEnabled
					? ["issues.read", "issues.write", "teams.admin"]
					: []),
				...(!gitEnabled
					? ["repos.read", "repos.write", "repos.admin"]
					: []),
			];
			return filterOpenApiSpec(await app.handle(request), disabled);
		}

		const live = LIVE.exec(path);
		if (live) {
			if (!issuesEnabled) {
				return problem(
					404,
					"Issues is disabled. Ask the operator to check the SYNC_ROOM binding.",
				);
			}
			return joinRoom(request, live[1]!.toUpperCase());
		}

		if (!gitEnabled && GIT_V1.test(path)) {
			return problem(
				404,
				"Git hosting is disabled. Ask the operator to check the ARTIFACTS binding.",
			);
		}
		if (
			!issuesEnabled &&
			path.startsWith("/api/v1/") &&
			!GIT_V1.test(path) &&
			!/^\/api\/v1\/(?:me(?:\/.*)?|meta|people(?:\/.*)?)$/.test(path)
		) {
			return problem(
				404,
				"Issues is disabled. Ask the operator to check the SYNC_ROOM binding.",
			);
		}

		return app.handle(request);
	},

	async scheduled() {
		if (!env.DB) return;
		await migrate(services.env.DB, MIGRATIONS);
		const consumers = gitEnabled
			? {
					"git.checks": new GitService({
						db: services.db,
						d1: env.DB,
						artifacts: env.ARTIFACTS!,
					}).checkConsumer(),
				}
			: {};
		await Promise.all([
			system ? system.expireLeases() : Promise.resolve(),
			drain(services.db, consumers),
		]);
	},
} satisfies ExportedHandler<typeof env>;

async function joinRoom(request: Request, team: string): Promise<Response> {
	if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
		return problem(426, "Open this with a WebSocket.");
	}
	const actor = (await authenticate(services, request))?.actor;
	if (!actor) return problem(401, "Sign in, or send a token.");
	if (!actor.permissions.has("issues.read")) {
		return problem(403, "This needs the issues.read permission.");
	}
	return services.env.SYNC_ROOM!.getByName(team).fetch(request);
}
