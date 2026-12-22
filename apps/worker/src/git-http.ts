import type { Services } from "@bolt-issues/api";
import { Problem } from "@bolt-issues/core";
import {
	ARTIFACTS_BASE_PATH,
	GitService,
	handleGitArtifacts,
	gitTarget,
	handleGitProxy,
	PR_PUSH_TOKEN_PREFIX,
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
 * - `/api/git/:repo.git/*`: cloning, fetching and pushing with an access token,
 *   or with a pull request's push credential. Never with a cookie.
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

	const target = gitTarget(pathname);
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
		return handleGitProxy(request, target, {
			async open({ repo, mode, secret }) {
				if (secret.startsWith(PR_PUSH_TOKEN_PREFIX))
					return git.openGit(repo, mode, { pushToken: secret });
				// Only the credential, as the API takes it, so that a
				// host's own tokens work here too and its cookies don't.
				const found = await authenticate(
					services,
					new Request(request.url, {
						headers: { authorization: `Bearer ${secret}` },
					}),
				);
				if (found && "refused" in found)
					throw new Problem(found.status ?? 403, found.refused);
				if (!found)
					throw new Problem(
						401,
						"Use an access token as the password.",
					);
				const { actor } = found;
				return git.openGit(repo, mode, {
					userId: actor.userId,
					credentialId: actor.credential.id,
					via: actor.via,
					permissions: actor.permissions,
				});
			},
			complete: (input) => git.completePush(input),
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
