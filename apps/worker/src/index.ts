import { authenticate, checkSignIn } from "./sign-in";
import { env, waitUntil } from "cloudflare:workers";
import {
	sharedMigrations,
	issueTables,
	drain,
	migrate,
} from "@bolt-issues/core";
import { createIssues } from "@bolt-issues/core/issues";
import { authMigrations } from "@bolt-issues/auth";
import { app } from "./app";
import { startServices } from "./services";

export { SyncRoom } from "./sync-room";
export type { App } from "./app";

const { ARTIFACTS: _unusedArtifacts, ...bindings } = env;
const services = startServices(bindings, waitUntil);
const enabled = !!bindings.SYNC_ROOM;
const MIGRATIONS = [
	...sharedMigrations,
	...authMigrations,
	...(enabled ? issueTables : []),
];
if (!enabled)
	console.error(
		"Issues is disabled. Restore the missing SYNC_ROOM binding and redeploy.",
	);
/** Writes the Worker makes on its own, such as expiring leases. */
const system =
	enabled &&
	env.DB &&
	createIssues({
		db: services.db,
		authorize: (_, permission) => permission === "teams.admin",
		onWrite: services.poke,
	}).forActor({ userId: "system", via: "system", credentialId: "system" });
const LIVE = /^\/api\/v1\/sync\/teams\/([A-Za-z][A-Za-z0-9]*)\/live$/;

export default {
	async fetch(request) {
		if (!env.DB)
			return problem(503, "Restore the DB binding and redeploy.");
		await migrate(services.env.DB, MIGRATIONS);
		const denied = await checkSignIn(services, request);
		if (denied) return denied;
		if (!enabled) return missingRoom(request);
		const live = LIVE.exec(new URL(request.url).pathname);
		if (live) return joinRoom(request, live[1]!.toUpperCase());
		return app.handle(request);
	},

	async scheduled() {
		if (!system) return;
		await migrate(services.env.DB, MIGRATIONS);
		await Promise.all([system.expireLeases(), drain(services.db, {})]);
	},
} satisfies ExportedHandler<typeof env>;

/**
 * The live socket is answered here rather than in Elysia, which doesn't
 * hand WebSockets through on Workers. The checks match `op()`'s.
 */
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

const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{ status, headers: { "content-type": "application/problem+json" } },
	);

// A partial installation must never reach an Issues handler. Keep shared
// authentication and metadata available to diagnose the missing binding.
async function missingRoom(request: Request): Promise<Response> {
	const path = new URL(request.url).pathname;
	if (path === "/openapi.json") {
		const spec = (await (await app.handle(request)).json()) as {
			paths: Record<string, Record<string, { "x-permission": string }>>;
		};
		for (const [url, methods] of Object.entries(spec.paths)) {
			for (const [method, op] of Object.entries(methods)) {
				if (
					["issues.read", "issues.write", "teams.admin"].includes(
						op["x-permission"],
					)
				)
					delete methods[method];
			}
			if (!Object.keys(methods).length) delete spec.paths[url];
		}
		return Response.json(spec);
	}
	if (
		path.startsWith("/api/v1/") &&
		!/^\/api\/v1\/(?:me(?:\/.*)?|meta|people(?:\/.*)?)$/.test(path)
	) {
		return problem(
			404,
			"Issues is disabled. Ask the operator to check the SYNC_ROOM binding.",
		);
	}
	return app.handle(request);
}
