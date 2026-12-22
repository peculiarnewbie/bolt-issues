import { checkSignIn } from "./sign-in";
import { env, waitUntil } from "cloudflare:workers";
import { migrate, sharedMigrations } from "@bolt-issues/core";
import { authMigrations } from "@bolt-issues/auth";
import { gitMigrations } from "@bolt-issues/git";
import { app } from "./git-app";
import { filterOpenApiSpec, handleGitRawRequest } from "./git-http";
import { startServices } from "./services";

// Ignore leftover Issues binding from a previous selection.
const { SYNC_ROOM: _unused, ...bindings } = env;
const services = startServices(bindings, waitUntil);
const gitEnabled = !!bindings.ARTIFACTS;
const MIGRATIONS = [
	...sharedMigrations,
	...authMigrations,
	...(gitEnabled ? gitMigrations : []),
];
if (!gitEnabled) {
	console.error(
		"Git hosting is disabled. Restore the missing ARTIFACTS binding and redeploy.",
	);
}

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
		if (!gitEnabled) {
			const path = new URL(request.url).pathname;
			if (path === "/openapi.json") {
				return filterOpenApiSpec(await app.handle(request), [
					"repos.read",
					"repos.write",
					"repos.admin",
				]);
			}
			if (
				path.startsWith("/api/v1/") &&
				!/^\/api\/v1\/(?:me(?:\/.*)?|meta|people(?:\/.*)?)$/.test(path)
			) {
				return problem(
					404,
					"Git hosting is disabled. Ask the operator to check the ARTIFACTS binding.",
				);
			}
		}
		return app.handle(request);
	},
} satisfies ExportedHandler<typeof env>;
