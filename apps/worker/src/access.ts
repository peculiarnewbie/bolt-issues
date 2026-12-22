import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import {
	permissionsFor,
	type Authenticate,
	type Authenticated,
	type Services,
} from "@bolt-issues/api";
import {
	admitIdentity,
	fromAnotherSite,
	identityUserId,
	type Recheck,
	type SignInAdapter,
} from "@bolt-issues/auth";
import { accessPolicy, type AccessPolicy } from "./access-policy";
import type { Env } from "./env";
import { APP_BASE_PATH, GIT_BASE_PATH, MEDIA_BASE_PATH } from "./raw-paths";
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
		token?: () => ReturnType<Authenticate>,
	): Promise<Response | undefined> => {
		const url = new URL(request.url);
		const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
		if (url.origin !== "https://" + policy.hostname)
			return deny(401, "Sign in through the configured Access hostname.");
		// Access stops requests at its edge, so what gets here without its
		// assertion came through a path the operator made public. Git asks
		// for a credential itself, and an opened app's address is one. Anything
		// else has to bring a live token.
		if (
			url.pathname.startsWith(GIT_BASE_PATH) ||
			url.pathname.startsWith(APP_BASE_PATH)
		)
			return;
		const caller = await token?.();
		if (caller && !url.pathname.startsWith("/api/auth/")) {
			if ("refused" in caller)
				return deny(caller.status ?? 403, caller.refused);
			return;
		}
		// Media answers these itself: a public folder's files, or a 401.
		if (
			!jwt &&
			url.pathname.startsWith(MEDIA_BASE_PATH) &&
			(request.method === "GET" || request.method === "HEAD")
		)
			return;
		if (!jwt)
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
		if (
			service &&
			(write ||
				!(
					services.env.SYNC_ROOM ||
					services.env.ARTIFACTS ||
					services.env.MEDIA
				))
		)
			return deny(403, "This service has read-only access.");
		const role = service ? "viewer" : "admin";
		const identity = {
			issuer: policy.issuer,
			kind: service ? ("service" as const) : ("person" as const),
			subject,
		};
		const who = await admitIdentity(
			services.db,
			{
				...identity,
				email: service
					? (await identityUserId(identity)) + "@service.invalid"
					: email,
				name: service ? "Read-only agent" : undefined,
				role,
			},
			{ now: () => new Date(), ownerEmail: null },
		);
		if ("refused" in who) return deny(403, who.refused);
		const { userId } = who;
		verified.set(request, {
			actor: {
				userId,
				role,
				via: service ? "access-service" : "access",
				credential: { kind: service ? "token" : "session", id: userId },
				permissions: permissionsFor(
					permissionTable(services.env),
					role,
					service
						? [
								...(services.env.SYNC_ROOM
									? (["issues.read"] as const)
									: []),
								...(services.env.ARTIFACTS
									? (["repos.read"] as const)
									: []),
								...(services.env.MEDIA
									? (["media.read"] as const)
									: []),
								...(services.env.APPS
									? (["apps.read"] as const)
									: []),
							]
						: undefined,
				),
			},
		});
	};
}

let gate: ReturnType<typeof accessGate> | undefined;

/** Cloudflare Access in front of the whole deployment. No cookie fallback. */
export function accessSignIn(
	services: Services<Env>,
	value: string,
): SignInAdapter {
	const policy = accessPolicy(JSON.parse(value));
	return {
		methods: ["access"],
		gate: (request, token) =>
			(gate ??= accessGate(policy))(services, request, token),
		authenticate: (request) => Promise.resolve(accessActor(request)),
		people: {
			now: () => new Date(),
			ownerEmail: policy.ownerEmail,
			managedBy: { name: "Cloudflare Access", roles: true },
		},
		async recheck({ email }): Promise<Recheck> {
			if (email === policy.ownerEmail) return {};
			return {
				refused: `Cloudflare Access no longer admits ${email}. Ask the deployment owner.`,
			};
		},
	};
}
