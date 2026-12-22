import type { Services } from "@bolt-issues/api";
import {
	ARTIFACTS_BASE_PATH,
	GitService,
	handleGitArtifacts,
	handlePrGitProxy,
	prGitTarget,
} from "@bolt-issues/git";
import { authenticate } from "./sign-in";
import type { Env } from "./env";

const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{ status, headers: { "content-type": "application/problem+json" } },
	);

/**
 * Handles raw Git HTTP endpoints mounted outside Elysia's `/api/v1` router:
 * - `/api/artifacts/*`: authenticated read-only `@cloudflare/artifacts/server` proxy
 * - `/api/repos/:repo/prs/:number/git/*`: token-scoped Git smart-HTTP push proxy
 *
 * Returns `null` when the request path does not belong to these endpoints.
 */
export async function handleGitRawRequest(
	services: Services<Env>,
	request: Request,
	upstreamFetch?: (request: Request) => Promise<Response>,
): Promise<Response | null> {
	const pathname = new URL(request.url).pathname;

	if (
		pathname === ARTIFACTS_BASE_PATH ||
		pathname.startsWith(`${ARTIFACTS_BASE_PATH}/`)
	) {
		if (!services.env.ARTIFACTS) {
			return problem(
				404,
				"Git hosting is disabled. Ask the operator to check the ARTIFACTS binding.",
			);
		}
		const actor = (await authenticate(services, request))?.actor;
		if (!actor) return problem(401, "Sign in, or send a token.");
		if (!actor.permissions.has("repos.read")) {
			return problem(403, "This needs the repos.read permission.");
		}
		return handleGitArtifacts(request, services.env.ARTIFACTS);
	}

	const target = prGitTarget(pathname);
	if (target) {
		if (!services.env.ARTIFACTS) {
			return problem(
				404,
				"Git hosting is disabled. Ask the operator to check the ARTIFACTS binding.",
			);
		}
		const git = new GitService({
			db: services.db,
			d1: services.env.DB,
			artifacts: services.env.ARTIFACTS,
		});
		return handlePrGitProxy(request, target, {
			verify: ({ repo, number, token }) =>
				git.verifyPrPushToken(repo, number, token),
			complete: async (input) => {
				await git.completePrPush(input);
			},
			...(upstreamFetch && { fetch: upstreamFetch }),
		});
	}

	return null;
}

/** Filters disabled module operations out of `/openapi.json` when bindings are missing. */
export async function filterOpenApiSpec(
	response: Response,
	disabledPermissions: readonly string[],
): Promise<Response> {
	const spec = (await response.json()) as {
		paths: Record<string, Record<string, { "x-permission": string }>>;
	};
	for (const [url, methods] of Object.entries(spec.paths)) {
		for (const [method, op] of Object.entries(methods)) {
			if (disabledPermissions.includes(op["x-permission"])) {
				delete methods[method];
			}
		}
		if (!Object.keys(methods).length) delete spec.paths[url];
	}
	return Response.json(spec);
}
