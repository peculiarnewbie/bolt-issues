import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** An app is a repository that runs. */
export const apps = sqliteTable("apps", {
	/** Names its data, so an app made again under the same name starts empty. */
	id: text("id").primaryKey(),
	/** Its repository's name, and its address. */
	name: text("name").notNull().unique(),
	title: text("title").notNull(),
	/** The commit held live. Null follows the default branch. */
	pinnedCommit: text("pinned_commit"),
	/** Who last chose, and when. */
	pinnedBy: text("pinned_by"),
	pinnedAt: text("pinned_at"),
	createdBy: text("created_by").notNull(),
	createdAt: text("created_at").notNull(),
});

/** One opening of an app. Its secret is part of the address it's served at. */
export const appSessions = sqliteTable(
	"app_sessions",
	{
		/** SHA-256 of the secret. */
		id: text("id").primaryKey(),
		appId: text("app_id").notNull(),
		/** What it reads and writes: `live`, or a commit's own data. */
		data: text("data").notNull(),
		commit: text("commit_hash").notNull(),
		tree: text("tree").notNull(),
		userId: text("user_id").notNull(),
		expiresAt: text("expires_at").notNull(),
	},
	(t) => [index("app_sessions_expires_idx").on(t.expiresAt)],
);
