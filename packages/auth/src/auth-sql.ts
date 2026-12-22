import type { Permission } from "@bolt-issues/api";
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";

/**
 * A browser's sign-in. The cookie carries the user and role for a few
 * minutes; past that, the cookie is reissued from this row, so revoking
 * it (or disabling the person) takes effect within minutes.
 */
export const sessions = sqliteTable(
	"sessions",
	{
		id: text("id").primaryKey(),
		userId: text("user_id").notNull(),
		/** How they signed in: `github`, `google`, `email` or `local`. */
		method: text("method").notNull(),
		createdAt: text("created_at").notNull(),
		refreshedAt: text("refreshed_at").notNull(),
		/** Slides forward on each refresh. */
		expiresAt: text("expires_at").notNull(),
	},
	(t) => [index("sessions_user_idx").on(t.userId)],
);

/** A sign-in account at a provider, tied to a person. */
export const identities = sqliteTable(
	"identities",
	{
		provider: text("provider").notNull(),
		/** The provider's stable id for the account, never its email. */
		subject: text("subject").notNull(),
		userId: text("user_id").notNull(),
		email: text("email").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.provider, t.subject] }),
		index("identities_user_idx").on(t.userId),
	],
);

/** An email address an admin let in, with the role it gets. */
export const invites = sqliteTable("invites", {
	email: text("email").primaryKey(),
	role: text("role").$type<"viewer" | "member" | "admin">().notNull(),
	invitedBy: text("invited_by").notNull(),
	createdAt: text("created_at").notNull(),
});

/** The one live sign-in code per address, stored as a keyed hash. */
export const emailCodes = sqliteTable("email_codes", {
	email: text("email").primaryKey(),
	codeHash: text("code_hash").notNull(),
	expiresAt: text("expires_at").notNull(),
	/** Wrong guesses at this code. */
	attempts: integer("attempts").notNull().default(0),
	/** Codes sent in the hour from `windowStart`. */
	sends: integer("sends").notNull().default(1),
	windowStart: text("window_start").notNull(),
	sentAt: text("sent_at").notNull(),
});

/**
 * A person's access token, for agents, scripts and Git. Only a hash of it
 * is stored. The person's role and account are read on every use.
 */
export const tokens = sqliteTable(
	"tokens",
	{
		id: text("id").primaryKey(),
		/** SHA-256 of the token, which is 256 random bits. */
		hash: text("hash").notNull().unique(),
		userId: text("user_id").notNull(),
		/** What the token is for. Recorded with what it writes. */
		name: text("name").notNull(),
		/** The permissions it may use, as a JSON array. */
		scopes: text("scopes", { mode: "json" })
			.$type<Permission[]>()
			.notNull(),
		createdAt: text("created_at").notNull(),
		expiresAt: text("expires_at").notNull(),
		/** Moved forward every few minutes at most, not on every use. */
		lastUsedAt: text("last_used_at"),
	},
	(t) => [index("tokens_user_idx").on(t.userId)],
);
