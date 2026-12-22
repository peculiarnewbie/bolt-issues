import { beforeEach, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { coreRoutes, createAuth, problems } from "@bolt-issues/api";
import {
	authMigrations,
	hostSignIn,
	identityUserId,
	peopleRoutes,
	type HostCaller,
	type HostSignIn,
} from "@bolt-issues/auth";
import { coreMigrations, migrate, users } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { permissionTable } from "../src/grants";
import { parseInstall } from "../install";
import type { Env } from "../src/env";

// A host application with accounts and roles of its own. It checks a cookie
// or a bearer token, as a service binding to its auth Worker would.
const accounts = new Map<string, HostCaller>();
const jane: HostCaller = {
	subject: "acct-1",
	email: "Jane@example.com",
	name: "Jane",
	role: "admin",
	credential: { kind: "session", id: "acme-session-1" },
};
const eli: HostCaller = {
	subject: "acct-2",
	email: "eli@example.com",
	name: "Eli",
	role: "viewer",
};
const acme: HostSignIn = {
	name: "ACME",
	issuer: "https://auth.example.com",
	roles: "host",
	async identify(request) {
		const key =
			request.headers.get("authorization")?.replace("Bearer ", "") ??
			/acme=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
		return (key && accounts.get(key)) || null;
	},
	signInUrl: (back) =>
		`https://auth.example.com/login?next=${encodeURIComponent(back)}`,
	signOutUrl: "https://auth.example.com/logout",
};

const origin = "https://issues.example.com";
const env = { SYNC_ROOM: {}, ARTIFACTS: {} } as unknown as Env;
let db: ReturnType<typeof drizzle>;

/** The Worker's order: the adapter's gate, then the routes. */
function start(host: HostSignIn = acme) {
	const adapter = hostSignIn({ db, permissions: permissionTable(env) }, host);
	const auth = createAuth(adapter.authenticate);
	const services = () => ({ env, db, waitUntil() {}, poke() {} });
	const app = new Elysia({ normalize: false }).use(problems).use(
		new Elysia({ prefix: "/api/v1" })
			.use(auth)
			.use(coreRoutes({ auth, services }))
			.use(peopleRoutes(auth, () => ({ db, config: adapter.people }))),
	);
	const call = async (
		path: string,
		as: string | null,
		init: RequestInit & { headers?: Record<string, string> } = {},
	) => {
		const request = new Request(origin + path, {
			...init,
			headers: {
				...(as && { cookie: `acme=${as}` }),
				...(init.body && { "content-type": "application/json" }),
				...init.headers,
			},
		});
		return (await adapter.gate!(request)) ?? app.handle(request);
	};
	return { adapter, call };
}
type Me = { id: string; email: string; role: string; permissions: string[] };
const me = async (response: Response) => (await response.json()) as Me;
const detail = async (response: Response) =>
	((await response.json()) as { detail: string }).detail;
const send = (method: string, body: unknown, headers = {}) => ({
	method,
	body: JSON.stringify(body),
	headers,
});

beforeEach(async () => {
	const DB = testD1();
	await migrate(DB, [...coreMigrations, ...authMigrations]);
	db = drizzle(DB);
	accounts.clear();
	accounts.set("jane", jane).set("eli", eli);
});

test("people from the host keep one id and follow its roles and names", async () => {
	const { call } = start();
	expect((await call("/api/v1/me", null)).status).toBe(401);
	expect((await call("/api/v1/me", "stranger")).status).toBe(401);

	const first = await me(await call("/api/v1/me", "jane"));
	expect(first).toMatchObject({ email: "jane@example.com", role: "admin" });
	expect(first.permissions).toContain("people.admin");

	accounts.set("jane", {
		...jane,
		email: "jane.doe@example.com",
		role: "viewer",
	});
	const later = await me(await call("/api/v1/me", "jane"));
	expect(later).toMatchObject({
		id: first.id,
		email: "jane.doe@example.com",
		role: "viewer",
	});
	expect(later.permissions).not.toContain("issues.write");

	// Turned off at the host: the next call is refused.
	accounts.delete("jane");
	expect((await call("/api/v1/me", "jane")).status).toBe(401);
});

test("an account without a role, a taken address or a turned-off person is refused with the reason", async () => {
	const { call } = start();
	const { role: _, ...roleless } = eli;
	accounts.set("eli", roleless);
	const noRole = await call("/api/v1/me", "eli");
	expect(noRole.status).toBe(403);
	expect(await detail(noRole)).toContain("ACME gave this account no role");

	const { id } = await me(await call("/api/v1/me", "jane"));
	accounts.set("other", { ...eli, email: jane.email });
	const taken = await call("/api/v1/me", "other");
	expect(taken.status).toBe(403);
	expect(await detail(taken)).toContain("belongs to another account");

	await db
		.update(users)
		.set({ disabledAt: new Date().toISOString() })
		.where(eq(users.id, id));
	const off = await call("/api/v1/me", "jane");
	expect(off.status).toBe(403);
	expect(await detail(off)).toContain("turned off");
});

test("tokens act for their person, within their scopes, never managing people", async () => {
	const { call, adapter } = start();
	const agent: HostCaller = {
		...jane,
		via: "ACME agent",
		credential: { kind: "token", id: "agent-1" },
	};
	accounts.set("full", agent);
	accounts.set("narrow", { ...agent, scopes: ["issues.read"] });
	const bearer = (key: string) => ({
		headers: { authorization: `Bearer ${key}` },
	});
	const full = await me(await call("/api/v1/me", null, bearer("full")));
	expect(full.id).toBe((await me(await call("/api/v1/me", "jane"))).id);
	expect(full.permissions).toContain("issues.write");
	expect(full.permissions).not.toContain("people.admin");
	const narrow = await call("/api/v1/me", null, bearer("narrow"));
	expect((await me(narrow)).permissions).toEqual(["issues.read"]);

	const found = await adapter.authenticate(
		new Request(origin, bearer("full")),
	);
	expect(found?.actor).toMatchObject({
		via: "ACME agent",
		credential: { kind: "token", id: "agent-1" },
	});
});

test("another site can't use the host's cookie to write or open a socket", async () => {
	const { call, adapter } = start();
	const team = send("POST", { key: "WEB", name: "Web" });
	for (const headers of [
		{ "sec-fetch-site": "same-site" },
		{ origin: "https://other.example.com" },
	]) {
		const post = await call("/api/v1/teams", "jane", { ...team, headers });
		expect(post.status).toBe(401);
		expect(
			await adapter.authenticate(
				new Request(origin + "/api/v1/sync/teams/WEB/live", {
					headers: {
						cookie: "acme=jane",
						upgrade: "websocket",
						...headers,
					},
				}),
			),
		).toBeNull();
	}
	expect((await call("/api/v1/teams", "jane", team)).status).toBe(200);
	expect((await call("/api/v1/teams", "eli", team)).status).toBe(403);
});

test("signing in and out goes to the host, and the built-in ways are off", async () => {
	const { call } = start();
	const go = async (path: string) =>
		new URL(
			(await call(path, null)).headers.get("location")!,
		).searchParams.get("next");
	expect(await go("/api/auth/host/start?return=/WEB/1")).toBe(
		origin + "/WEB/1",
	);
	for (const bad of ["//evil.example", "https://evil.example", "/api/x"])
		expect(
			await go(`/api/auth/host/start?return=${encodeURIComponent(bad)}`),
		).toBe(origin + "/");

	const out = await call("/api/auth/sign-out", "jane", { method: "POST" });
	expect(await out.json()).toEqual({
		ok: true,
		url: "https://auth.example.com/logout",
	});
	for (const path of ["local", "email/start", "email/verify"])
		expect(
			(await call(`/api/auth/${path}`, null, send("POST", {}))).status,
		).toBe(404);
	expect((await call("/api/auth/github/start", null)).status).toBe(404);
});

test("with host roles, roles and invites are changed at the host", async () => {
	const { call } = start();
	const { id } = await me(await call("/api/v1/me", "eli"));
	const role = await call(
		`/api/v1/people/${id}`,
		"jane",
		send("PATCH", { role: "admin" }),
	);
	expect(role.status).toBe(409);
	expect(await detail(role)).toContain("Roles come from ACME");
	const invite = send("POST", { email: "sam@example.com" });
	expect((await call("/api/v1/people/invites", "jane", invite)).status).toBe(
		409,
	);
	const off = send("PATCH", { disabled: true });
	expect((await call(`/api/v1/people/${id}`, "jane", off)).status).toBe(200);
	expect((await call("/api/v1/me", "eli")).status).toBe(403);
});

test("with local roles, the owner is an admin and sets everyone else's", async () => {
	const { call } = start({
		...acme,
		roles: "local",
		ownerEmail: "jane@example.com",
	});
	expect((await me(await call("/api/v1/me", "jane"))).role).toBe("admin");
	// The host's idea of a role is ignored.
	accounts.set("eli", { ...eli, role: "admin" });
	const person = await me(await call("/api/v1/me", "eli"));
	expect(person.role).toBe("member");
	const change = send("PATCH", { role: "viewer" });
	expect(
		(await call(`/api/v1/people/${person.id}`, "jane", change)).status,
	).toBe(200);
	expect((await me(await call("/api/v1/me", "eli"))).role).toBe("viewer");
	// Claiming the owner's address doesn't make someone the owner.
	accounts.set("eli", { ...eli, email: "jane@example.com" });
	expect(await me(await call("/api/v1/me", "eli"))).toMatchObject({
		email: "eli@example.com",
		role: "viewer",
	});
});

test("ids derived from an identity never change", async () => {
	// Installs behind Access hold rows under this id.
	expect(
		await identityUserId({
			issuer: "https://acme.cloudflareaccess.com",
			kind: "person",
			subject: "person",
		}),
	).toBe("5a6d7640e25067afefcaab3f9d20d248d3a32d525f9e09ef4bb9dae95635efa8");
});

test("an install without Access uses the built-in sign-in", () => {
	const base = { name: "issues", accountId: "a".repeat(32) };
	expect(
		parseInstall({
			...base,
			ownerEmail: "Jane@example.com",
			allowedDomains: ["example.com"],
		}),
	).toMatchObject({
		access: undefined,
		ownerEmail: "jane@example.com",
		allowedDomains: ["example.com"],
	});
	for (const bad of [
		{},
		{ ownerEmail: "jane" },
		{ ownerEmail: "jane@example.com", allowedDomains: "example.com" },
		{ ownerEmail: "jane@example.com", allowedDomains: ["@example.com"] },
	])
		expect(() => parseInstall({ ...base, ...bad })).toThrow("ownerEmail");
});
