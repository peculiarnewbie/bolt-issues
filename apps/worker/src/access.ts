import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { eq } from "drizzle-orm";
import { users } from "@bolt-issues/core";
import {
	permissionsFor,
	type Authenticated,
	type Services,
} from "@bolt-issues/api";
import { fromAnotherSite } from "@bolt-issues/auth";
import { accessPolicy, type AccessPolicy } from "./access-policy";
import type { Env } from "./env";
import { permissionTable } from "./grants";

const verified = new WeakMap<Request, Authenticated>();
export const accessActor = (request: Request) => verified.get(request) ?? null;

const deny = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{
			status,
			headers: {
				"content-type": "application/problem+json",
				"cache-control": "no-store",
			},
		},
	);

async function stableId(issuer: string, kind: string, subject: string) {
	const bytes = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify([issuer, kind, subject])),
	);
	return Array.from(new Uint8Array(bytes), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/** The standalone adapter owns verification. No Access dependency crosses into Issues. */
export function accessGate(
	policy: AccessPolicy,
	keys: JWTVerifyGetKey = createRemoteJWKSet(
		new URL("/cdn-cgi/access/certs", policy.issuer),
	),
) {
	return async (
		services: Services<Env>,
		request: Request,
	): Promise<Response | undefined> => {
		const url = new URL(request.url);
		const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
		if (url.origin !== "https://" + policy.hostname || !jwt)
			return deny(401, "Sign in through the configured Access hostname.");
		const write = !["GET", "HEAD", "OPTIONS"].includes(request.method);
		const socket =
			request.headers.get("upgrade")?.toLowerCase() === "websocket";
		if (
			(write || socket) &&
			(fromAnotherSite(request) ||
				(request.headers.has("origin") &&
					request.headers.get("origin") !== url.origin))
		)
			return deny(403, "Use the same origin as the application.");
		if (url.pathname.startsWith("/api/auth/"))
			return deny(404, "This installation uses Cloudflare Access.");
		let claims;
		try {
			({ payload: claims } = await jwtVerify(jwt, keys, {
				issuer: policy.issuer,
				audience: policy.audience,
				algorithms: ["RS256"],
				requiredClaims: ["exp", "iat"],
			}));
		} catch {
			return deny(
				401,
				"Refresh the Access session for this application.",
			);
		}
		if (
			claims.type !== "app" ||
			typeof claims.iat !== "number" ||
			claims.iat > Math.floor(Date.now() / 1000) + 30
		)
			return deny(401, "Use a current application assertion.");
		const service =
			claims.common_name !== undefined ||
			claims.service_token_id !== undefined ||
			!claims.sub;
		const subject = service ? claims.common_name : claims.sub;
		const email =
			typeof claims.email === "string" ? claims.email.toLowerCase() : "";
		if (
			typeof subject !== "string" ||
			!subject ||
			(service
				? !policy.readers.includes(subject)
				: email !== policy.ownerEmail)
		)
			return deny(
				403,
				"Ask the deployment owner to grant access to this identity.",
			);
		if (service && (write || !services.env.SYNC_ROOM))
			return deny(403, "This service has read-only Issues access.");
		const userId = await stableId(
			policy.issuer,
			service ? "service" : "person",
			subject,
		);
		const address = service ? userId + "@service.invalid" : email;
		const role = service ? "viewer" : "admin";
		const { db } = services;
		const read = async () =>
			(await db.select().from(users).where(eq(users.id, userId)))[0];
		let user = await read();
		if (!user) {
			// Never join an existing account by an email collision.
			await db
				.insert(users)
				.values({
					id: userId,
					email: address,
					role,
					name: service ? "Read-only agent" : email.split("@")[0]!,
					createdAt: new Date().toISOString(),
				})
				.onConflictDoNothing();
			user = await read();
		}
		if (
			!user ||
			user.disabledAt ||
			user.email !== address ||
			user.role !== role
		)
			return deny(
				403,
				"Check this identity's directory mapping with the owner.",
			);
		verified.set(request, {
			actor: {
				userId,
				role,
				via: service ? "access-service" : "access",
				credential: { kind: service ? "token" : "session", id: userId },
				permissions: permissionsFor(
					permissionTable(services.env),
					role,
					service ? ["issues.read"] : undefined,
				),
			},
		});
	};
}

let gate: ReturnType<typeof accessGate> | undefined;
/** Called before discovery, API and socket routes. No cookie fallback in Access mode. */
export function checkAccess(services: Services<Env>, request: Request) {
	const value = services.env.ACCESS_POLICY;
	if (value === undefined) return;
	gate ??= accessGate(accessPolicy(JSON.parse(value)));
	return gate(services, request);
}
