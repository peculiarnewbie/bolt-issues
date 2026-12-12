import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * The event log: things that happen outside an issue (a pull request
 * opened, a push, a CI result), appended by producers in the same batch as
 * their own write and read by consumers at their own pace.
 */
export const events = sqliteTable("events", {
	seq: integer("seq").primaryKey({ autoIncrement: true }),
	/** The source's own id for the event, so a redelivery is a no-op. */
	id: text("id").notNull().unique(),
	source: text("source").notNull(),
	kind: text("kind").notNull(),
	/** A ref: `github:acme/web#12`, `git:web@main`. */
	subject: text("subject").notNull(),
	payload: text("payload", { mode: "json" })
		.$type<Record<string, unknown>>()
		.notNull(),
	at: text("at").notNull(),
});

/** How far each consumer has read, and why it stopped if it failed. */
export const eventCursors = sqliteTable("event_cursors", {
	consumer: text("consumer").primaryKey(),
	seq: integer("seq").notNull(),
	error: text("error"),
	failedAt: text("failed_at"),
});
