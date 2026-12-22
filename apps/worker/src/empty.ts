import { checkSignIn } from "./sign-in";
import { env, waitUntil } from "cloudflare:workers";
import { migrate, sharedMigrations } from "@bolt-issues/core";
import { authMigrations } from "@bolt-issues/auth";
import { app } from "./empty-app";
import { startServices } from "./services";

const migrations = [...sharedMigrations, ...authMigrations];
// Ignore leftover bindings from a previous selection.
const { SYNC_ROOM: _unused, ARTIFACTS: _unusedArtifacts, ...bindings } = env;
const services = startServices(bindings, waitUntil);

export default {
	async fetch(request) {
		if (!env.DB)
			return new Response("Missing DB binding.", { status: 503 });
		await migrate(env.DB, migrations);
		const denied = await checkSignIn(services, request);
		if (denied) return denied;
		return app.handle(request);
	},
} satisfies ExportedHandler<typeof env>;
