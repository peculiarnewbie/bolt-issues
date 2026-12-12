import { and, eq, lte, sql, SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { conflict, invalid } from "./problem";
import { receipts, writeGuards } from "./receipts-sql";
import { newId } from "./ids";

type Db = DrizzleD1Database;
type Batch = BatchItem<"sqlite">;
type Caller = { userId: string; credentialId: string };
type Scope = Caller & { mutationId: string; operation: string };
export type Receipt = {
	scope: Scope;
	fingerprint: string;
	now: number;
	committed: boolean;
};

// Object property order must not matter. Array order (e.g. criteria) does.
async function fingerprint(input: unknown) {
	const json = JSON.stringify(input, (_, value) => {
		if (!value || typeof value !== "object" || Array.isArray(value))
			return value;
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((key) => [key, value[key]]),
		);
	});
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(json),
	);
	return [...new Uint8Array(digest)]
		.map((n) => n.toString(16).padStart(2, "0"))
		.join("");
}

const matches = (scope: Scope) =>
	and(
		eq(receipts.userId, scope.userId),
		eq(receipts.credentialId, scope.credentialId),
		eq(receipts.operation, scope.operation),
		eq(receipts.mutationId, scope.mutationId),
	)!;

async function replay(db: Db, receipt: Receipt) {
	const [row] = await db
		.select()
		.from(receipts)
		.where(matches(receipt.scope));
	if (!row || row.expiresAt <= receipt.now) return;
	if (row.fingerprint !== receipt.fingerprint) {
		throw conflict(
			"This Mutation-Id was used for different input. Retry the original request or use a new ID.",
		);
	}
	return row.result;
}

/** Call only after authorization. All v1 writes return 200 and a JSON value. */
export async function withMutation<T>(
	db: Db,
	actor: Caller,
	mutationId: string | null | undefined,
	operation: string,
	input: unknown,
	run: (receipt?: Receipt) => Promise<T>,
	now = new Date(),
): Promise<T> {
	if (mutationId == null) return run();
	if (!/^[!-~]{1,128}$/.test(mutationId))
		throw invalid(
			"Send a Mutation-Id of 1–128 visible ASCII characters without spaces.",
		);
	const receipt: Receipt = {
		scope: {
			userId: actor.userId,
			credentialId: actor.credentialId,
			mutationId,
			operation,
		},
		fingerprint: await fingerprint(input),
		now: now.getTime(),
		committed: false,
	};
	const previous = await replay(db, receipt);
	if (previous !== undefined) return JSON.parse(previous) as T;
	try {
		const result = await run(receipt);
		// Successful no-ops (including nextIssue returning null) have no
		// domain batch. Remember those results too.
		if (!receipt.committed) await commit(db, receipt, [], result);
		return result;
	} catch (error) {
		// A racing winner may have committed between the initial lookup
		// and validation, or caused our batch to lose the unique-key race.
		const winner = await replay(db, receipt);
		if (winner !== undefined) return JSON.parse(winner) as T;
		throw error;
	}
}

/** The unique receipt and all effects of a write share one D1 transaction. */
export async function commit(
	db: Db,
	receipt: Receipt | undefined,
	writes: readonly Batch[],
	result: unknown,
): Promise<unknown[]> {
	const batch = [...writes];
	if (receipt) {
		const { scope, now, fingerprint } = receipt;
		batch.push(
			db
				.delete(receipts)
				.where(and(matches(scope), lte(receipts.expiresAt, now))),
			db
				.delete(receipts)
				.where(
					sql`rowid IN (SELECT rowid FROM mutation_receipts WHERE expires_at <= ${now} LIMIT 50)`,
				),
			db.insert(receipts).values({
				...scope,
				fingerprint,
				expiresAt: now + 86_400_000,
				result: result instanceof SQL ? result : JSON.stringify(result),
			}),
		);
	}
	const results = await db.batch(batch as [Batch, ...Batch[]]);
	if (receipt) receipt.committed = true;
	return results.slice(0, writes.length);
}

/** An unmet condition fails the check constraint and rolls back the batch. */
export function guard(db: Db, condition: SQL): Batch[] {
	const id = newId();
	return [
		db.insert(writeGuards).values({
			id,
			valid: sql`CASE WHEN ${condition} THEN 1 ELSE 0 END`,
		}),
		db.delete(writeGuards).where(eq(writeGuards.id, id)),
	];
}

export function staleWrite(error: unknown): boolean {
	for (let cause = error; cause instanceof Error; cause = cause.cause) {
		if (
			cause.message.includes(
				"CHECK constraint failed: write_precondition",
			)
		)
			return true;
	}
	return false;
}
