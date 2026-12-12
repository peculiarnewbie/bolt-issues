/**
 * The Worker applies its own migrations, so every way of deploying works,
 * the Deploy button included. Each package and module ships its migrations
 * as data (generated from drizzle-kit's SQL), and the Worker calls
 * `migrate` before it serves the first request in each isolate.
 */

export type Migration = {
	/** Unique across the deployment: `<package>/<drizzle-kit name>`. */
	id: string;
	/** A recorded legacy migration that already created this baseline. */
	includedIn?: string;
	statements: readonly string[];
};

// A host can install several libraries on one binding. Each immutable plan
// gets its own cache entry, and the ledger handles overlapping migrations.
const applied = new WeakMap<
	D1Database,
	WeakMap<readonly Migration[], Promise<void>>
>();

/**
 * Applies the migrations that haven't been applied yet, in order. Cheap
 * after the first call in an isolate: the result is remembered per
 * database and migration plan. A failure is forgotten so the next request
 * tries again.
 */
export function migrate(
	db: D1Database,
	migrations: readonly Migration[],
): Promise<void> {
	let plans = applied.get(db);
	if (!plans) {
		plans = new WeakMap();
		applied.set(db, plans);
	}
	const known = plans.get(migrations);
	if (known) return known;
	const run = applyPending(db, migrations).catch((error: unknown) => {
		plans.delete(migrations);
		throw error;
	});
	plans.set(migrations, run);
	return run;
}

async function applyPending(
	db: D1Database,
	migrations: readonly Migration[],
): Promise<void> {
	const done = await appliedIds(db);
	// Before adopting any part of a combined installation, verify that all
	// selected baseline tables and indexes still match the original DDL.
	const inherited = migrations.filter(
		(m) => !done.has(m.id) && m.includedIn && done.has(m.includedIn),
	);
	if (inherited.length) {
		const rows = await db
			.prepare(
				"SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL",
			)
			.all<{ name: string; sql: string }>();
		const normalize = (sql: string) =>
			sql.trim().replace(/;$/, "").replace(/\s+/g, " ");
		const actual = new Set(rows.results.map((row) => normalize(row.sql)));
		for (const step of inherited)
			for (const statement of step.statements) {
				if (!actual.has(normalize(statement))) {
					const object = statement.split(/[(\n]/)[0];
					throw new Error(
						"Cannot adopt " +
							step.id +
							". Check the original database schema for " +
							object +
							".",
					);
				}
			}
	}
	for (const migration of migrations) {
		if (done.has(migration.id)) continue;
		// The ledger row goes first: if another isolate applies the same
		// migration at the same moment, our insert fails on the primary key
		// and D1 rolls the whole batch back.
		const ledger = db
			.prepare("INSERT INTO _migrations (id, applied_at) VALUES (?, ?)")
			.bind(migration.id, new Date().toISOString());
		const adopted = inherited.includes(migration);
		const statements = adopted
			? []
			: migration.statements.map((sql) => db.prepare(sql));
		try {
			await db.batch([ledger, ...statements]);
		} catch (error) {
			const raced = await db
				.prepare("SELECT 1 AS found FROM _migrations WHERE id = ?")
				.bind(migration.id)
				.first();
			if (raced) continue;
			throw new Error(
				`Migration ${migration.id} failed: ${messageOf(error)}`,
				{ cause: error },
			);
		}
	}
}

async function appliedIds(db: D1Database): Promise<Set<string>> {
	try {
		const { results } = await db
			.prepare("SELECT id FROM _migrations")
			.all<{ id: string }>();
		return new Set(results.map((row) => row.id));
	} catch (error) {
		if (!messageOf(error).includes("no such table")) throw error;
		await db
			.prepare(
				"CREATE TABLE IF NOT EXISTS _migrations " +
					"(id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
			)
			.run();
		return new Set();
	}
}

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** Splits drizzle-kit's SQL output into statements. */
export const statementsOf = (sql: string): string[] =>
	sql
		.split("--> statement-breakpoint")
		.map((statement) => statement.trim())
		.filter((statement) => statement.length > 0);
