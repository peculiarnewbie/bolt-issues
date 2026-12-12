/**
 * A D1 database over bun:sqlite, for unit tests. It implements the part of
 * D1's API that Drizzle and our own code use: `prepare`, `bind`, `all`,
 * `first`, `run`, `raw`, `exec` and `batch`. A batch runs in one
 * transaction, as D1's does, so rollback behaviour matches production.
 *
 * Tests that need the real runtime (Durable Objects, bindings, limits) run
 * on the local stack instead.
 */
import { Database, type SQLQueryBindings } from "bun:sqlite";

type Row = Record<string, unknown>;
type Params = SQLQueryBindings[];

class Statement {
	constructor(
		private readonly sqlite: Database,
		private readonly sql: string,
		private readonly params: Params = [],
	) {}

	bind(...params: unknown[]): Statement {
		return new Statement(this.sqlite, this.sql, params as Params);
	}

	async all<T = Row>(): Promise<D1Result<T>> {
		return this.allSync<T>();
	}

	async first<T = Row>(column?: string): Promise<T | null> {
		const row = this.sqlite
			.query(this.sql)
			.get(...this.params) as Row | null;
		if (row === null) return null;
		return (column === undefined ? row : row[column]) as T;
	}

	async run<T = Row>(): Promise<D1Result<T>> {
		return this.allSync<T>();
	}

	async raw<T = unknown[]>(options?: {
		columnNames?: boolean;
	}): Promise<T[]> {
		const query = this.sqlite.query(this.sql);
		const rows = query.values(...this.params) as T[];
		return options?.columnNames ? [query.columnNames as T, ...rows] : rows;
	}

	/** Runs the statement and reports rows and changes the way D1 does. */
	allSync<T>(): D1Result<T> {
		const query = this.sqlite.query(this.sql);
		const started = performance.now();
		let results: T[] = [];
		let changes = 0;
		let lastRowId = 0;
		if (query.columnNames.length > 0) {
			results = query.all(...this.params) as T[];
		} else {
			const outcome = query.run(...this.params);
			changes = outcome.changes;
			lastRowId = Number(outcome.lastInsertRowid);
		}
		return {
			success: true,
			results,
			meta: {
				duration: performance.now() - started,
				size_after: 0,
				rows_read: results.length,
				rows_written: changes,
				last_row_id: lastRowId,
				changed_db: changes > 0,
				changes,
			},
		};
	}
}

/** A fresh in-memory database, or a shared one to simulate two isolates. */
export function testD1(sqlite = new Database(":memory:")): D1Database {
	const d1 = {
		prepare: (sql: string) => new Statement(sqlite, sql),
		async batch<T>(statements: Statement[]): Promise<D1Result<T>[]> {
			return sqlite.transaction(() =>
				statements.map((statement) => statement.allSync<T>()),
			)();
		},
		async exec(sql: string): Promise<D1ExecResult> {
			const started = performance.now();
			sqlite.run(sql);
			return { count: 1, duration: performance.now() - started };
		},
		withSession: () => d1,
		dump: () => {
			throw new Error("dump isn't supported in tests");
		},
	};
	return d1 as unknown as D1Database;
}
