import {
	check,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const receipts = sqliteTable(
	"mutation_receipts",
	{
		userId: text("user_id").notNull(),
		credentialId: text("credential_id").notNull(),
		operation: text("operation").notNull(),
		mutationId: text("mutation_id").notNull(),
		fingerprint: text("fingerprint").notNull(),
		result: text("result").notNull(),
		expiresAt: integer("expires_at").notNull(),
	},
	(t) => [
		primaryKey({
			columns: [t.userId, t.credentialId, t.operation, t.mutationId],
		}),
		index("mutation_expiry").on(t.expiresAt),
	],
);

// A batch guard turns a stale conditional write into a rollback. No rows
// survive a successful guard (the same batch removes its sentinel).
export const writeGuards = sqliteTable(
	"write_guards",
	{
		id: text("id").primaryKey(),
		valid: integer("valid").notNull(),
	},
	(t) => [check("write_precondition", sql`${t.valid} = 1`)],
);
