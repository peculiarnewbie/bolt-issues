import { and, eq, ne } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Refusal, Role } from "@bolt-issues/api";
import { users } from "@bolt-issues/core";
import { normalEmail } from "./config";
import type { Admitted } from "./policy";

/** An account another system has already verified. */
export type Identity = {
	/** Which system: its issuer URL or another permanent id. */
	issuer: string;
	kind: "person" | "service";
	/** The system's permanent id for the account. */
	subject: string;
	email: string;
	name?: string | undefined;
	avatarUrl?: string | null | undefined;
	/** The system's role for them. Without it, the role here is kept. */
	role?: Role | undefined;
};

/** The person's id here. Existing installs depend on it: never change it. */
export async function identityUserId(
	identity: Pick<Identity, "issuer" | "kind" | "subject">,
): Promise<string> {
	const { issuer, kind, subject } = identity;
	const bytes = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify([issuer, kind, subject])),
	);
	return Array.from(new Uint8Array(bytes), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/**
 * The local person for a verified account, added on their first call and
 * kept up to date with what the other system says. An account never takes
 * over an existing person by having the same address, because the address
 * may have been given to someone else since.
 */
export async function admitIdentity(
	db: DrizzleD1Database,
	identity: Identity,
	options: { now(): Date; ownerEmail: string | null },
): Promise<Admitted | Refusal> {
	const id = await identityUserId(identity);
	const email = normalEmail(identity.email);
	// By the address on the row, never the claimed one: an account can't
	// become the owner by taking on an address someone else holds.
	const roleOf = (held: string, otherwise: Role): Role =>
		identity.role ??
		(options.ownerEmail !== null && held === options.ownerEmail
			? "admin"
			: otherwise);
	const read = async () =>
		(await db.select().from(users).where(eq(users.id, id)))[0];
	let user = await read();
	if (!user) {
		await db
			.insert(users)
			.values({
				id,
				email,
				name: identity.name?.trim() || email.split("@")[0]!,
				avatarUrl: identity.avatarUrl ?? null,
				role: roleOf(email, "member"),
				createdAt: options.now().toISOString(),
			})
			.onConflictDoNothing();
		user = await read();
		if (!user)
			return {
				refused:
					`${email} belongs to another account here. Ask the ` +
					"operator to check this deployment's people.",
			};
	}
	if (user.disabledAt)
		return {
			refused: `The account for ${email} is turned off. Ask an admin.`,
		};

	const next = {
		email,
		name: identity.name?.trim() || user.name,
		avatarUrl:
			identity.avatarUrl === undefined
				? user.avatarUrl
				: identity.avatarUrl,
		role: user.role,
	};
	if (next.email !== user.email) {
		const [taken] = await db
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.email, email), ne(users.id, id)));
		if (taken) next.email = user.email;
	}
	next.role = roleOf(next.email, user.role);
	if (
		next.email !== user.email ||
		next.name !== user.name ||
		next.avatarUrl !== user.avatarUrl ||
		next.role !== user.role
	)
		await db.update(users).set(next).where(eq(users.id, id));
	return { userId: id, role: next.role };
}
