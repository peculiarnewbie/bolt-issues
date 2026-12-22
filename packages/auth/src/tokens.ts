import { and, asc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	permissionsFor,
	type Authenticated,
	type Permission,
	type PermissionTable,
	type Refusal,
} from "@bolt-issues/api";
import {
	commit,
	conflict,
	guard,
	invalid,
	notFound,
	Problem,
	staleWrite,
	users,
	type Receipt,
} from "@bolt-issues/core";
import type { SignInAdapter } from "./adapter";
import { tokens } from "./auth-sql";
import { randomToken, tokenHash } from "./crypto";

type Db = DrizzleD1Database;

/** Leads every token, so that one left in code or a log is recognizable. */
export const TOKEN_PREFIX = "bolt_pat_";
export const TOKEN_DAYS = { default: 90, max: 365 } as const;
const MAX_TOKENS = 50;
/** How long a token goes between checks with a host, and `lastUsedAt` moves. */
const RECHECK_MS = 5 * 60_000;
/** How long an expired token stays listed, so its owner can see why. */
const KEEP_EXPIRED_MS = 30 * 86_400_000;

export type TokenContext = {
	permissions: PermissionTable;
	now?: () => Date;
} & Pick<SignInAdapter, "recheck" | "noTokens">;

/** One of our tokens in `Authorization: Bearer`, or null. */
export function tokenOf(request: Request): string | null {
	const header = request.headers.get("authorization")?.trim() ?? "";
	const token = /^Bearer +(\S+)$/i.exec(header)?.[1];
	return token?.startsWith(TOKEN_PREFIX) ? token : null;
}

const dead: Refusal = {
	status: 401,
	refused:
		"This token is wrong, expired or revoked. Ask the person it acts for " +
		"to make a new one.",
};

/**
 * The actor for a token: its owner, with their role as it is now, narrowed
 * to the token's scopes.
 */
export async function authenticateToken(
	db: Db,
	context: TokenContext,
	token: string,
): Promise<Authenticated | Refusal> {
	const now = context.now?.() ?? new Date();
	const [row] = await db
		.select({
			id: tokens.id,
			name: tokens.name,
			scopes: tokens.scopes,
			expiresAt: tokens.expiresAt,
			lastUsedAt: tokens.lastUsedAt,
			userId: users.id,
			email: users.email,
			role: users.role,
			disabledAt: users.disabledAt,
		})
		.from(tokens)
		.innerJoin(users, eq(users.id, tokens.userId))
		.where(eq(tokens.hash, await tokenHash(token)));
	if (!row || row.expiresAt <= now.toISOString()) return dead;
	if (context.noTokens) return { refused: context.noTokens };
	if (row.disabledAt)
		return {
			refused: `The account for ${row.email} is turned off. Ask an admin.`,
		};
	let { role } = row;
	const cutoff = new Date(now.getTime() - RECHECK_MS).toISOString();
	if (row.lastUsedAt === null || row.lastUsedAt < cutoff) {
		if (context.recheck) {
			let checked;
			try {
				checked = await context.recheck(row);
			} catch (error) {
				console.error("checking a token's owner failed", error);
				return {
					status: 503,
					refused:
						"Couldn't check that this token's owner still has an " +
						"account. Try again shortly.",
				};
			}
			if ("refused" in checked) return checked;
			role = checked.role ?? role;
		}
		await db
			.update(tokens)
			.set({ lastUsedAt: now.toISOString() })
			.where(
				and(
					eq(tokens.id, row.id),
					or(
						isNull(tokens.lastUsedAt),
						lt(tokens.lastUsedAt, cutoff),
					),
				),
			);
	}
	return {
		actor: {
			userId: row.userId,
			role,
			via: "token",
			label: row.name,
			credential: { kind: "token", id: row.id },
			permissions: permissionsFor(context.permissions, role, row.scopes),
		},
	};
}

export type Token = {
	id: string;
	name: string;
	scopes: Permission[];
	createdAt: string;
	expiresAt: string;
	lastUsedAt: string | null;
};

const columns = {
	id: tokens.id,
	name: tokens.name,
	scopes: tokens.scopes,
	createdAt: tokens.createdAt,
	expiresAt: tokens.expiresAt,
	lastUsedAt: tokens.lastUsedAt,
};

/** A person's tokens, oldest first. Never the tokens themselves. */
export const listTokens = (db: Db, userId: string): Promise<Token[]> =>
	db
		.select(columns)
		.from(tokens)
		.where(eq(tokens.userId, userId))
		.orderBy(asc(tokens.createdAt), asc(tokens.id));

/**
 * Makes a token and returns it. It can't be read again: the receipt for
 * retries is kept without it.
 */
export async function createToken(
	db: Db,
	context: TokenContext,
	userId: string,
	input: {
		name: string;
		scopes: readonly string[];
		expiresInDays?: number;
	},
	receipt?: Receipt,
): Promise<Token & { token: string }> {
	if (context.noTokens) throw new Problem(403, context.noTokens);
	const now = context.now?.() ?? new Date();
	const name = input.name.trim();
	if (!name) throw invalid("Name the token after what will use it.");
	const days = input.expiresInDays ?? TOKEN_DAYS.default;
	// Read live: the session's own copy can be minutes old.
	const [owner] = await db
		.select({ role: users.role, disabledAt: users.disabledAt })
		.from(users)
		.where(eq(users.id, userId));
	if (!owner || owner.disabledAt)
		throw new Problem(403, "This account is turned off. Ask an admin.");
	const grantable = permissionsFor(
		context.permissions,
		owner.role,
		Object.keys(context.permissions) as Permission[],
	);
	const scopes = [...new Set(input.scopes)] as Permission[];
	const refused = scopes.filter((scope) => !grantable.has(scope));
	if (!scopes.length || refused.length)
		throw invalid(
			(refused.length
				? `You can't give a token ${refused.join(", ")}. `
				: "Choose at least one permission. ") +
				`Yours can have: ${[...grantable].join(", ") || "none"}.`,
		);
	const live = await db.$count(
		tokens,
		and(eq(tokens.userId, userId), gt(tokens.expiresAt, now.toISOString())),
	);
	if (live >= MAX_TOKENS)
		throw conflict(
			`You have ${live} tokens, the most allowed. Revoke one first.`,
		);

	const token = TOKEN_PREFIX + randomToken(32);
	const row: Token = {
		id: crypto.randomUUID(),
		name,
		scopes,
		createdAt: now.toISOString(),
		expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(),
		lastUsedAt: null,
	};
	const statements = [
		db
			.delete(tokens)
			.where(
				and(
					eq(tokens.userId, userId),
					lt(
						tokens.expiresAt,
						new Date(now.getTime() - KEEP_EXPIRED_MS).toISOString(),
					),
				),
			),
		db
			.insert(tokens)
			.values({ ...row, userId, hash: await tokenHash(token) }),
	];
	await commit(db, receipt, statements, { ...row, token: null });
	return { ...row, token };
}

/** Stops one of the person's tokens at once. */
export async function revokeToken(
	db: Db,
	userId: string,
	id: string,
	receipt?: Receipt,
): Promise<{ ok: true }> {
	try {
		await commit(
			db,
			receipt,
			[
				...guard(
					db,
					sql`EXISTS (SELECT 1 FROM tokens WHERE id = ${id} AND user_id = ${userId})`,
				),
				db
					.delete(tokens)
					.where(and(eq(tokens.id, id), eq(tokens.userId, userId))),
			],
			{ ok: true },
		);
	} catch (error) {
		if (staleWrite(error))
			throw notFound(
				"You have no such token. It may be revoked already.",
			);
		throw error;
	}
	return { ok: true };
}

/** For a batch: drops every token a person has. */
export const endTokensOf = (db: Db, userId: string) =>
	db.delete(tokens).where(eq(tokens.userId, userId));
