import { and, count, eq, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Role } from "@bolt-issues/api";
import { newId, users } from "@bolt-issues/core";
import { identities, invites } from "./auth-sql";
import { normalEmail, type AuthConfig, type SignInMethod } from "./config";

type Db = DrizzleD1Database;

/** Who a provider says someone is. Only verified addresses get here. */
export type Profile = {
	method: SignInMethod;
	/** The provider's stable account id; the address for email and local. */
	subject: string;
	email: string;
	name: string;
	avatarUrl: string | null;
};

export type Admitted = { userId: string; role: Role };

/** A sign-in the policy refuses, with what to tell the person. */
export class SignInRefused extends Error {}

/**
 * Lets someone in, or refuses. A known account signs in as its person; a
 * known address links the new account to its person. A new person needs
 * to be the owner, invited, or at an allowed domain; in local development
 * the first person is an admin and the rest are members.
 */
export async function admit(
	db: Db,
	config: AuthConfig,
	profile: Profile,
): Promise<Admitted> {
	const email = normalEmail(profile.email);
	const owner = email === config.ownerEmail;
	const oauth = profile.method === "github" || profile.method === "google";
	const now = config.now().toISOString();

	const [linked] = oauth
		? await db
				.select({ user: users })
				.from(identities)
				.innerJoin(users, eq(users.id, identities.userId))
				.where(
					and(
						eq(identities.provider, profile.method),
						eq(identities.subject, profile.subject),
					),
				)
		: [];
	const [byEmail] = linked
		? [linked]
		: await db
				.select({ user: users })
				.from(users)
				.where(eq(users.email, email));
	const known = byEmail?.user;

	if (known) {
		if (owner && (known.role !== "admin" || known.disabledAt)) {
			await db
				.update(users)
				.set({ role: "admin", disabledAt: null })
				.where(eq(users.id, known.id));
			known.role = "admin";
			known.disabledAt = null;
		}
		if (known.disabledAt) {
			throw new SignInRefused(
				`The account for ${known.email} is turned off. Ask an admin.`,
			);
		}
		if (oauth && !linked) {
			await db
				.insert(identities)
				.values({
					provider: profile.method,
					subject: profile.subject,
					userId: known.id,
					email,
					createdAt: now,
				})
				.onConflictDoNothing();
		}
		return { userId: known.id, role: known.role };
	}

	const role = await roleForNewPerson(db, config, email, profile.method);
	if (!role) {
		throw new SignInRefused(
			`${email} hasn't been invited. Ask an admin to invite you.`,
		);
	}
	const userId = newId();
	await db.batch([
		db.insert(users).values({
			id: userId,
			email,
			name: profile.name.trim() || email.split("@")[0]!,
			avatarUrl: profile.avatarUrl,
			role,
			createdAt: now,
		}),
		...(oauth
			? [
					db.insert(identities).values({
						provider: profile.method,
						subject: profile.subject,
						userId,
						email,
						createdAt: now,
					}),
				]
			: []),
		db.delete(invites).where(eq(invites.email, email)),
	]);
	return { userId, role };
}

/**
 * The role a new address would join with, or null when it may not sign
 * in. Email codes are only sent to addresses that may.
 */
export async function roleForNewPerson(
	db: Db,
	config: AuthConfig,
	email: string,
	method: SignInMethod,
): Promise<Role | null> {
	if (email === config.ownerEmail) return "admin";
	const [invite] = await db
		.select({ role: invites.role })
		.from(invites)
		.where(eq(invites.email, email));
	if (invite) return invite.role;
	const domain = email.slice(email.lastIndexOf("@") + 1);
	if (config.allowedDomains.includes(domain)) return "member";
	if (method === "local") {
		const [people] = await db
			.select({ n: count() })
			.from(users)
			.where(isNull(users.disabledAt));
		return people!.n === 0 ? "admin" : "member";
	}
	return null;
}

/** True when `email` may sign in: an active person, or one who may join. */
export async function mayAdmit(
	db: Db,
	config: AuthConfig,
	email: string,
): Promise<boolean> {
	const [known] = await db
		.select({ disabledAt: users.disabledAt })
		.from(users)
		.where(eq(users.email, email));
	if (known) return !known.disabledAt || email === config.ownerEmail;
	return (await roleForNewPerson(db, config, email, "email")) !== null;
}
