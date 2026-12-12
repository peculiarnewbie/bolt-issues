import { and, eq, gt, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Role } from "@bolt-issues/api";
import { newId, users } from "@bolt-issues/core";
import { sessions } from "./auth-sql";
import type { AuthConfig, SignInMethod } from "./config";
import { cookieName, readCookie, setCookie } from "./cookies";
import type { Admitted } from "./policy";

type Db = DrizzleD1Database;

/** How long the cookie's claims hold before the session row is checked. */
export const CLAIMS_SECONDS = 5 * 60;
/** How long a session lasts without being used. */
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

const COOKIE = "session";

/** What the session cookie carries, signed. Short names: it's sent a lot. */
type Claims = {
	/** Session id. */
	s: string;
	/** User id. */
	u: string;
	/** Role. */
	r: Role;
	/** When the claims stop holding, in seconds since the epoch. */
	x: number;
};

export type Session = {
	sessionId: string;
	userId: string;
	role: Role;
	/** A reissued cookie to send back, when the claims were refreshed. */
	setCookie?: string;
};

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const later = (date: Date, s: number) =>
	new Date(date.getTime() + s * 1000).toISOString();

/** Starts a session and returns its `Set-Cookie`. */
export async function startSession(
	db: Db,
	config: AuthConfig,
	request: Request,
	who: Admitted,
	method: SignInMethod,
): Promise<string> {
	const now = config.now();
	const id = newId();
	await db.insert(sessions).values({
		id,
		userId: who.userId,
		method,
		createdAt: now.toISOString(),
		refreshedAt: now.toISOString(),
		expiresAt: later(now, SESSION_SECONDS),
	});
	return cookieFor(
		config,
		request,
		{ s: id, u: who.userId, r: who.role },
		now,
	);
}

/**
 * The request's session. Within `CLAIMS_SECONDS` of its last refresh the
 * cookie alone answers; after that the session row and the person are
 * read again, so a sign-out, a role change or a turned-off account lands
 * within minutes, and the cookie is reissued.
 */
export async function readSession(
	db: Db,
	config: AuthConfig,
	request: Request,
): Promise<Session | null> {
	const value = readCookie(request, cookieName(request, COOKIE));
	if (!value) return null;
	const claims = await config.keys.verify<Claims>("cookie", value);
	if (!claims || typeof claims.s !== "string") return null;
	const now = config.now();
	// A receipt can contain data the caller no longer has permission to see.
	// Consult the live session and role before any retryable command.
	const freshClaims = claims.x > seconds(now);
	if (freshClaims && !request.headers.has("Mutation-Id")) {
		return { sessionId: claims.s, userId: claims.u, role: claims.r };
	}
	const [row] = await db
		.select({ role: users.role })
		.from(sessions)
		.innerJoin(users, eq(users.id, sessions.userId))
		.where(
			and(
				eq(sessions.id, claims.s),
				gt(sessions.expiresAt, now.toISOString()),
				isNull(users.disabledAt),
			),
		);
	if (!row) return null;
	if (freshClaims && row.role === claims.r) {
		return { sessionId: claims.s, userId: claims.u, role: row.role };
	}
	await db
		.update(sessions)
		.set({
			refreshedAt: now.toISOString(),
			expiresAt: later(now, SESSION_SECONDS),
		})
		.where(eq(sessions.id, claims.s));
	const fresh = { s: claims.s, u: claims.u, r: row.role };
	return {
		sessionId: claims.s,
		userId: claims.u,
		role: row.role,
		setCookie: await cookieFor(config, request, fresh, now),
	};
}

/** Ends the request's session; returns the `Set-Cookie` that clears it. */
export async function endSession(
	db: Db,
	config: AuthConfig,
	request: Request,
): Promise<string> {
	const value = readCookie(request, cookieName(request, COOKIE));
	const claims = value
		? await config.keys.verify<Claims>("cookie", value)
		: null;
	if (claims) await db.delete(sessions).where(eq(sessions.id, claims.s));
	return setCookie(request, COOKIE, "", 0);
}

/** Ends every session a person has, such as when they're turned off. */
export const endSessionsOf = (db: Db, userId: string) =>
	db.delete(sessions).where(eq(sessions.userId, userId));

async function cookieFor(
	config: AuthConfig,
	request: Request,
	claims: Omit<Claims, "x">,
	now: Date,
): Promise<string> {
	const value = await config.keys.sign("cookie", {
		...claims,
		x: seconds(now) + CLAIMS_SECONDS,
	} satisfies Claims);
	return setCookie(request, COOKIE, value, SESSION_SECONDS);
}
