import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Authenticated } from "@bolt-issues/api";
import type { AuthConfig } from "./config";
import { readSession } from "./sessions";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * True when a browser sent this request from another site. Cookies are
 * SameSite=Lax already; this also refuses same-site subdomains and old
 * browsers' cross-site writes. Requests without these headers (the CLI,
 * curl) aren't from a browser page and pass.
 */
export function fromAnotherSite(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site) return site !== "same-origin" && site !== "none";
	const origin = request.headers.get("origin");
	return origin !== null && origin !== new URL(request.url).origin;
}

/**
 * The actor for a request: a session cookie for now; tokens come with
 * the CLI. A session cookie on a write from another site counts as none.
 */
export async function authenticate(
	db: DrizzleD1Database,
	config: AuthConfig,
	request: Request,
): Promise<Authenticated | null> {
	if (!SAFE.has(request.method) && fromAnotherSite(request)) return null;
	const session = await readSession(db, config, request);
	if (!session) return null;
	return {
		actor: {
			userId: session.userId,
			role: session.role,
			permissions: config.permissions(session.role),
			via: "web",
			credential: { kind: "session", id: session.sessionId },
		},
		...(session.setCookie && { setCookie: session.setCookie }),
	};
}
