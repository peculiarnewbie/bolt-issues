import { env, waitUntil } from "cloudflare:workers";
import {
	drain,
	migrate,
	sharedMigrations,
	type Consumer,
	type Migration,
} from "@bolt-issues/core";
import { authMigrations } from "@bolt-issues/auth";
import type { PermissionTable, Services } from "@bolt-issues/api";
import type { Env } from "./env";
import { filterOpenApiSpec, problem } from "./http";
import { startServices } from "./services";
import { checkSignIn } from "./sign-in";

const TOOL_BINDINGS = [
	"SYNC_ROOM",
	"ARTIFACTS",
	"MEDIA",
	"APPS",
	"APP_RUNNER",
	"LOADER",
] as const;
type ToolBinding = (typeof TOOL_BINDINGS)[number];

/** One tool of the build. scripts/build.mjs picks them from BOLT_TOOLS. */
export type Part = {
	/** As people know it, for messages about a missing binding. */
	title: string;
	/** The bindings it can't work without. */
	bindings: readonly ToolBinding[];
	permissions: PermissionTable;
	migrations: readonly Migration[];
	/** Its paths under /api/v1/. Issues has none, and gets what's left. */
	paths?: RegExp;
	/** Answers what can't go through Elysia: sockets, streams and Git. */
	raw?(services: Services<Env>, request: Request): Promise<Response | null>;
	consumers?(services: Services<Env>): Record<string, Consumer>;
	cron?(services: Services<Env>): Promise<unknown>;
};

const SHARED = /^\/api\/v1\/(?:me(?:\/.*)?|meta|people(?:\/.*)?)$/;

/** The Worker around a build's routes. A part without its binding is off. */
export function createWorker(
	app: { handle(request: Request): Response | Promise<Response> },
	parts: readonly Part[],
): ExportedHandler<Env> {
	// A binding left over from an earlier selection doesn't count.
	const bindings: Env = { ...(env as Env) };
	for (const name of TOOL_BINDINGS)
		if (!parts.some((part) => part.bindings.includes(name)))
			delete bindings[name];
	const services = startServices(bindings, waitUntil);
	const missing = (part: Part) =>
		part.bindings.filter((name) => !bindings[name]);
	const off = parts.filter((part) => missing(part).length);
	const on = parts.filter((part) => !off.includes(part));
	for (const part of off)
		console.error(
			`${part.title} is disabled. Restore the missing ${missing(part).join(", ")} binding and redeploy.`,
		);
	const migrations = [
		...sharedMigrations,
		...authMigrations,
		...on.flatMap((part) => part.migrations),
	];
	const hidden = off.flatMap((part) => Object.keys(part.permissions));

	return {
		async fetch(request) {
			if (!bindings.DB)
				return problem(503, "Restore the DB binding and redeploy.");
			await migrate(bindings.DB, migrations);
			const denied = await checkSignIn(services, request);
			if (denied) return denied;
			for (const part of parts) {
				const answer = await part.raw?.(services, request);
				if (answer) return answer;
			}
			if (off.length) {
				const path = new URL(request.url).pathname;
				if (path === "/openapi.json")
					return filterOpenApiSpec(await app.handle(request), hidden);
				// A part that is off must never reach its handlers.
				if (path.startsWith("/api/v1/") && !SHARED.test(path)) {
					const owner =
						parts.find((part) => part.paths?.test(path)) ??
						parts.find((part) => !part.paths);
					if (owner && off.includes(owner))
						return problem(404, disabled(owner));
				}
			}
			return app.handle(request);
		},

		async scheduled() {
			if (!bindings.DB || !on.length) return;
			await migrate(bindings.DB, migrations);
			await Promise.all([
				...on.map((part) => part.cron?.(services)),
				drain(
					services.db,
					Object.assign(
						{},
						...on.map((part) => part.consumers?.(services)),
					) as Record<string, Consumer>,
				),
			]);
		},
	};
}

const disabled = ({ title, bindings }: Pick<Part, "title" | "bindings">) =>
	`${title} is disabled. Ask the operator to check the ${bindings.join(", ")} binding${bindings.length > 1 ? "s" : ""}.`;
