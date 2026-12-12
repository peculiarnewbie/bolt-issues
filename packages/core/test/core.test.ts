import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import {
	appendEvent,
	coreMigrations,
	drain,
	eventCursors,
	migrate,
	newId,
	type LoggedEvent,
	type Migration,
} from "../src";
import { testD1 } from "./d1";

const tables = async (d1: D1Database) =>
	(
		await d1
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
			.all<{ name: string }>()
	).results.map((row) => row.name);

describe("newId", () => {
	test("sorts in the order made, within a millisecond too", () => {
		const ids = Array.from({ length: 1000 }, () =>
			newId(1_765_000_000_000),
		);
		expect(new Set(ids).size).toBe(1000);
		expect([...ids].sort()).toEqual(ids);
		expect(newId(1_765_000_000_001) > ids.at(-1)!).toBe(true);
		expect(ids[0]).toMatch(/^[0-9a-hjkmnp-tv-z]{26}$/);
	});
});

describe("migrate", () => {
	test("applies pending migrations once, in order", async () => {
		const d1 = testD1();
		await migrate(d1, coreMigrations);
		await migrate(d1, coreMigrations);
		expect(await tables(d1)).toEqual(
			expect.arrayContaining(["_migrations", "events", "event_cursors"]),
		);
	});

	test("two isolates racing apply each migration once", async () => {
		const sqlite = new Database(":memory:");
		const extra: Migration = {
			id: "test/0001",
			statements: ["CREATE TABLE extra (id TEXT PRIMARY KEY)"],
		};
		const all = [...coreMigrations, extra];
		await Promise.all([
			migrate(testD1(sqlite), all),
			migrate(testD1(sqlite), all),
		]);
		const ids = sqlite.query("SELECT id FROM _migrations").values().flat();
		expect(ids).toEqual(all.map((m) => m.id));
	});

	test("a failed migration rolls back and is retried next time", async () => {
		const d1 = testD1();
		const broken: Migration = {
			id: "test/broken",
			statements: ["CREATE TABLE half (id TEXT)", "NOT SQL"],
		};
		await expect(migrate(d1, [broken])).rejects.toThrow(
			/test\/broken failed/,
		);
		expect(await tables(d1)).not.toContain("half");
		const fixed = {
			...broken,
			statements: ["CREATE TABLE half (id TEXT)"],
		};
		await migrate(d1, [fixed]);
		expect(await tables(d1)).toContain("half");
	});
});

describe("event log", () => {
	const setup = async () => {
		const d1 = testD1();
		await migrate(d1, coreMigrations);
		return drizzle(d1);
	};
	const pr = (n: number) => ({
		id: `gh-${n}`,
		source: "github",
		kind: "pr.opened" as const,
		subject: `github:acme/web#${n}` as const,
		payload: {
			title: `Fix WEB-${n}`,
			body: "",
			url: `https://example.test/${n}`,
			head: "fix",
			base: "main",
			draft: false,
		},
	});

	test("a new consumer starts at the end, then sees new events in order", async () => {
		const db = await setup();
		await db.batch([appendEvent(db, pr(1))]);
		const seen: string[] = [];
		const consumers = {
			links: async (e: LoggedEvent) => void seen.push(e.subject),
		};
		await drain(db, consumers);
		expect(seen).toEqual([]);
		await db.batch([appendEvent(db, pr(2)), appendEvent(db, pr(3))]);
		await drain(db, consumers);
		await drain(db, consumers);
		expect(seen).toEqual(["github:acme/web#2", "github:acme/web#3"]);
	});

	test("appending the same event twice is a no-op", async () => {
		const db = await setup();
		const seen: number[] = [];
		await drain(db, { c: async (e) => void seen.push(e.seq) });
		await db.batch([appendEvent(db, pr(1)), appendEvent(db, pr(1))]);
		await drain(db, { c: async (e) => void seen.push(e.seq) });
		expect(seen).toHaveLength(1);
	});

	test("a failing consumer stops, records why, and resumes there", async () => {
		const db = await setup();
		const seen: number[] = [];
		let failOn: number | null = 2;
		const consumers = {
			c: async (e: LoggedEvent) => {
				const n = Number(e.id.slice(3));
				if (n === failOn) throw new Error("upstream down");
				seen.push(n);
			},
		};
		await drain(db, consumers);
		await db.batch([
			appendEvent(db, pr(1)),
			appendEvent(db, pr(2)),
			appendEvent(db, pr(3)),
		]);
		await drain(db, consumers, { report: () => {} });
		expect(seen).toEqual([1]);
		const [cursor] = await db.select().from(eventCursors);
		expect(cursor?.error).toBe("upstream down");
		failOn = null;
		await drain(db, consumers);
		expect(seen).toEqual([1, 2, 3]);
		const [after] = await db.select().from(eventCursors);
		expect(after?.error).toBeNull();
	});
});
