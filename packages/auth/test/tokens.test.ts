import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
	CORE_PERMISSIONS,
	type Authenticated,
	type Refusal,
} from "@bolt-issues/api";
import { coreMigrations, migrate, users } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import {
	authenticateToken,
	authMigrations,
	createToken,
	listTokens,
	revokeToken,
	tokenOf,
	tokens,
	updatePerson,
	type TokenContext,
} from "../src";

let db: DrizzleD1Database;
let clock: Date;
let context: TokenContext;
const later = (minutes: number) => {
	clock = new Date(clock.getTime() + minutes * 60_000);
};
const use = (token: string, using = context) =>
	authenticateToken(db, using, token);
const may = (found: Authenticated | Refusal) => [
	...(found.actor?.permissions ?? []),
];

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, [...coreMigrations, ...authMigrations]);
	db = drizzle(d1);
	clock = new Date("2026-12-11T12:00:00.000Z");
	context = { permissions: CORE_PERMISSIONS, now: () => clock };
	const createdAt = clock.toISOString();
	await db.insert(users).values([
		{
			id: "jane",
			email: "jane@example.com",
			name: "Jane",
			role: "admin",
			createdAt,
		},
		{
			id: "eli",
			email: "eli@example.com",
			name: "Eli",
			role: "admin",
			createdAt,
		},
	]);
});

test("a token acts for its owner with its scopes, and only its hash is kept", async () => {
	const made = await createToken(db, context, "jane", {
		name: " Build agent ",
		scopes: ["issues.read", "issues.write"],
	});
	expect(made.token).toMatch(/^bolt_pat_[\w-]{43}$/);
	expect(made.name).toBe("Build agent");
	expect(made.expiresAt).toBe("2027-03-11T12:00:00.000Z");
	expect(JSON.stringify(await db.select().from(tokens))).not.toContain(
		made.token,
	);
	expect(await use(made.token)).toMatchObject({
		actor: {
			userId: "jane",
			label: "Build agent",
			via: "token",
			credential: { kind: "token", id: made.id },
		},
	});
	expect(may(await use(made.token))).toEqual(["issues.read", "issues.write"]);
	const [listed] = await listTokens(db, "jane");
	expect(listed).not.toHaveProperty("hash");
	expect(listed).not.toHaveProperty("token");
	expect(await listTokens(db, "eli")).toEqual([]);
});

test("a demotion narrows a token at once", async () => {
	const { token } = await createToken(db, context, "jane", {
		name: "Agent",
		scopes: ["issues.read", "teams.admin"],
	});
	await use(token);
	await db.update(users).set({ role: "viewer" }).where(eq(users.id, "jane"));
	expect(may(await use(token))).toEqual(["issues.read"]);
});

test("wrong, expired, revoked and turned-off tokens are refused", async () => {
	const make = () =>
		createToken(db, context, "jane", {
			name: "Agent",
			scopes: ["issues.read"],
			expiresInDays: 1,
		});
	const [a, b, c] = [await make(), await make(), await make()];
	expect(await use(`${a.token}x`)).toMatchObject({ status: 401 });

	await expect(revokeToken(db, "eli", a.id)).rejects.toMatchObject({
		status: 404,
	});
	await revokeToken(db, "jane", a.id);
	expect(await use(a.token)).toMatchObject({ status: 401 });

	const people = { now: () => clock, ownerEmail: null };
	await updatePerson(db, people, "jane", { disabled: true });
	expect(await use(b.token)).toMatchObject({ status: 401 });
	await expect(make()).rejects.toMatchObject({ status: 403 });
	// Coming back doesn't bring old tokens back.
	await updatePerson(db, people, "jane", { disabled: false });
	expect(await use(b.token)).toMatchObject({ status: 401 });

	const d = await make();
	later(24 * 60);
	expect(await use(d.token)).toMatchObject({ status: 401 });
	expect(await use(c.token)).toMatchObject({ status: 401 });
});

test("a token can't be given what its owner lacks or no token may hold", async () => {
	const make = (userId: string, ...scopes: string[]) =>
		createToken(db, context, userId, { name: "Agent", scopes });
	await expect(make("jane", "people.admin")).rejects.toThrow("people.admin");
	await expect(make("jane", "nonsense")).rejects.toThrow("nonsense");
	await db.update(users).set({ role: "viewer" }).where(eq(users.id, "eli"));
	await expect(make("eli", "issues.write")).rejects.toThrow(
		"Yours can have: issues.read.",
	);
});

test("another system is asked about the owner every few minutes, not every call", async () => {
	let asked = 0;
	let answer: () => { role?: "viewer" } | Refusal = () => ({});
	const hosted: TokenContext = {
		...context,
		recheck: async () => (asked++, answer()),
	};
	const { token, id } = await createToken(db, hosted, "jane", {
		name: "Agent",
		scopes: ["issues.write"],
	});
	await use(token, hosted);
	await use(token, hosted);
	expect(asked).toBe(1);
	later(6);
	answer = () => ({ refused: "gone" });
	expect(await use(token, hosted)).toEqual({ refused: "gone" });
	// A refusal isn't remembered as a success.
	expect(await use(token, hosted)).toEqual({ refused: "gone" });
	answer = () => {
		throw new Error("offline");
	};
	expect(await use(token, hosted)).toMatchObject({ status: 503 });
	answer = () => ({ role: "viewer" });
	expect(may(await use(token, hosted))).toEqual([]);
	const [row] = await db.select().from(tokens).where(eq(tokens.id, id));
	expect(row!.lastUsedAt).toBe(clock.toISOString());
	expect(await use(token, { ...context, noTokens: "off here" })).toEqual({
		refused: "off here",
	});
});

test("only our own bearer tokens are picked up", () => {
	const of = (authorization: string) =>
		tokenOf(new Request("https://x.test", { headers: { authorization } }));
	expect(of("Bearer bolt_pat_abc")).toBe("bolt_pat_abc");
	expect(of("Bearer acme_abc")).toBeNull();
	expect(of(`Basic ${btoa("git:bolt_pat_abc")}`)).toBeNull();
});
