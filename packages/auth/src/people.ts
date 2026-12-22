import { and, asc, count, eq, isNull, ne, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Role } from "@bolt-issues/api";
import {
	commit,
	guard,
	staleWrite,
	type Receipt,
	conflict,
	invalid,
	notFound,
	users,
} from "@bolt-issues/core";
import { invites } from "./auth-sql";
import { normalEmail, type AuthConfig } from "./config";
import { endSessionsOf } from "./sessions";
import { endTokensOf } from "./tokens";

type Db = DrizzleD1Database;

/** Who decides who is here and what role they hold. */
export type PeopleConfig = Pick<AuthConfig, "now" | "ownerEmail"> & {
	/** Set when people come from another system, with its name. */
	managedBy?: { name: string; roles: boolean };
};

export type Person = {
	id: string;
	name: string;
	email: string;
	avatarUrl: string | null;
	role: Role;
	disabled: boolean;
};

const columns = {
	id: users.id,
	name: users.name,
	email: users.email,
	avatarUrl: users.avatarUrl,
	role: users.role,
	disabledAt: users.disabledAt,
};

const toPerson = ({
	disabledAt,
	...row
}: {
	disabledAt: string | null;
} & Omit<Person, "disabled">): Person => ({ ...row, disabled: !!disabledAt });

/** Everyone, by name. The client loads this once and resolves ids. */
export async function listPeople(db: Db): Promise<Person[]> {
	const rows = await db.select(columns).from(users).orderBy(asc(users.name));
	return rows.map(toPerson);
}

export async function getPerson(db: Db, id: string): Promise<Person> {
	const [row] = await db.select(columns).from(users).where(eq(users.id, id));
	if (!row) throw notFound(`There's nobody with id ${id}.`);
	return toPerson(row);
}

/**
 * Changes a person's role, or turns their account off or on. Turning it
 * off ends their sessions and deletes their tokens. The owner stays an admin, and there's always
 * at least one active admin.
 */
export async function updatePerson(
	db: Db,
	config: PeopleConfig,
	id: string,
	patch: { role?: Role; disabled?: boolean },
	receipt?: Receipt,
): Promise<Person> {
	const person = await getPerson(db, id);
	const role = patch.role ?? person.role;
	const disabled = patch.disabled ?? person.disabled;
	if (role !== person.role && config.managedBy?.roles) {
		throw conflict(
			`Roles come from ${config.managedBy.name}. Change ${person.email}'s role there.`,
		);
	}
	const losesAdmin =
		person.role === "admin" && (role !== "admin" || disabled);
	if (losesAdmin && person.email === config.ownerEmail) {
		throw conflict(
			`${person.email} is the owner (OWNER_EMAIL), who is always an admin.`,
		);
	}
	if (losesAdmin && !person.disabled) {
		const [others] = await db
			.select({ n: count() })
			.from(users)
			.where(
				and(
					eq(users.role, "admin"),
					isNull(users.disabledAt),
					ne(users.id, id),
				),
			);
		if (others!.n === 0) {
			throw conflict(
				`${person.name} is the last admin. Make someone else an admin first.`,
			);
		}
	}
	const set: Partial<typeof users.$inferInsert> = { role };
	if (disabled !== person.disabled) {
		set.disabledAt = disabled ? config.now().toISOString() : null;
	}
	const result = { ...person, role, disabled };
	await commit(
		db,
		receipt,
		[
			db.update(users).set(set).where(eq(users.id, id)),
			...(disabled && !person.disabled
				? [endSessionsOf(db, id), endTokensOf(db, id)]
				: []),
		],
		result,
	);
	return result;
}

export type Invite = { email: string; role: Role; invitedBy: string };

export const listInvites = (db: Db): Promise<Invite[]> =>
	db
		.select({
			email: invites.email,
			role: invites.role,
			invitedBy: invites.invitedBy,
		})
		.from(invites)
		.orderBy(asc(invites.email));

/** Lets an address sign in with `role`. Inviting it again changes the role. */
export async function invitePerson(
	db: Db,
	config: PeopleConfig,
	by: string,
	input: { email: string; role?: Role },
	receipt?: Receipt,
): Promise<Invite> {
	if (config.managedBy) {
		throw conflict(
			`People come from ${config.managedBy.name}. Give ${input.email} access there.`,
		);
	}
	const email = normalEmail(input.email);
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		throw invalid(`"${input.email}" isn't an email address.`);
	}
	const [existing] = await db
		.select({ id: users.id })
		.from(users)
		.where(eq(users.email, email));
	if (existing) {
		throw conflict(
			`${email} already has an account. Change their role with updatePerson.`,
		);
	}
	const invite = { email, role: input.role ?? "member", invitedBy: by };
	await commit(
		db,
		receipt,
		[
			db
				.insert(invites)
				.values({ ...invite, createdAt: config.now().toISOString() })
				.onConflictDoUpdate({
					target: invites.email,
					set: { role: invite.role, invitedBy: by },
				}),
		],
		invite,
	);
	return invite;
}

export async function removeInvite(
	db: Db,
	input: string,
	receipt?: Receipt,
): Promise<void> {
	const email = normalEmail(input);
	try {
		await commit(
			db,
			receipt,
			[
				...guard(
					db,
					sql`EXISTS (SELECT 1 FROM invites WHERE email = ${email})`,
				),
				db.delete(invites).where(eq(invites.email, email)),
			],
			{ ok: true },
		);
	} catch (error) {
		if (staleWrite(error)) throw notFound(`${email} isn't invited.`);
		throw error;
	}
}
