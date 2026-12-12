import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
	id: text("id").primaryKey(),
	email: text("email").notNull().unique(),
	name: text("name").notNull(),
	avatarUrl: text("avatar_url"),
	role: text("role").$type<"viewer" | "member" | "admin">().notNull(),
	createdAt: text("created_at").notNull(),
	disabledAt: text("disabled_at"),
});
