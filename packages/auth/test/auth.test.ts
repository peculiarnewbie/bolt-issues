import { beforeEach, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
	CORE_PERMISSIONS,
	createAuth,
	permissionsFor,
	problems,
} from "@bolt-issues/api";
import { coreMigrations, migrate, users } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import {
	admit,
	authMigrations,
	authenticate,
	configFromEnv,
	emailCodes,
	identities,
	invites,
	Keys,
	peopleRoutes,
	readSession,
	sessions,
	signInRoutes,
	startSession,
	type AuthConfig,
	type AuthEnv,
	type EmailMessage,
	type Fetch,
} from "../src";

let db: DrizzleD1Database;
let config: AuthConfig;
let clock: Date;
let mail: EmailMessage[];
let fetched: { url: string; body?: string }[];
let fakeFetch: Fetch;

const minutes = (n: number) => {
	clock = new Date(clock.getTime() + n * 60_000);
};

const configure = (env: AuthEnv = {}) => {
	config = configFromEnv(
		{
			AUTH_SECRET: "s".repeat(40),
			OWNER_EMAIL: "Owner@Example.com",
			...env,
		},
		{
			permissions: (role) => permissionsFor(CORE_PERMISSIONS, role),
			sendEmail: async (message) => void mail.push(message),
			fetch: (url, init) => fakeFetch(url, init),
			now: () => clock,
		},
	);
};

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, [...coreMigrations, ...authMigrations]);
	db = drizzle(d1);
	clock = new Date("2026-12-11T12:00:00.000Z");
	mail = [];
	fetched = [];
	fakeFetch = async () => new Response("unexpected", { status: 500 });
	configure();
});

const services = () => ({ db, config });
const auth = createAuth((request) => authenticate(db, config, request));
const app = new Elysia({ normalize: false })
	.use(problems)
	.use(signInRoutes(services))
	.use(new Elysia({ prefix: "/api/v1" }).use(peopleRoutes(auth, services)));

const at = (path: string, init: RequestInit = {}) =>
	app.handle(new Request(`https://issues.example.com${path}`, init));
const json = (body: unknown, headers: Record<string, string> = {}) => ({
	method: "POST",
	headers: { "content-type": "application/json", ...headers },
	body: JSON.stringify(body),
});
const body = async (response: Response): Promise<any> => response.json();
const cookieOf = (response: Response, name = "__Host-session") =>
	response.headers
		.getSetCookie()
		.find((c) => c.startsWith(`${name}=`))
		?.split(";")[0];

const person = (email: string, name = "Someone") =>
	admit(db, config, {
		method: "email",
		subject: email,
		email,
		name,
		avatarUrl: null,
	});
const requestWith = (cookie: string, init: RequestInit = {}) =>
	new Request("https://issues.example.com/api/v1/me", {
		...init,
		headers: { cookie, ...init.headers },
	});

describe("Keys", () => {
	test("signs, and refuses altered values and other uses", async () => {
		const keys = new Keys("k".repeat(32));
		const value = await keys.sign("cookie", { u: "jane" });
		expect(await keys.verify("cookie", value)).toEqual({ u: "jane" });
		expect(await keys.verify("oauth-state", value)).toBeNull();
		const [body, mac] = value.split(".");
		const forged = btoa(JSON.stringify({ u: "omar" })).replace(/=+$/, "");
		expect(await keys.verify("cookie", `${forged}.${mac}`)).toBeNull();
		expect(await keys.verify("cookie", `${body}.${mac}x`)).toBeNull();
		expect(await keys.verify("cookie", "garbage")).toBeNull();
		expect(() => new Keys("short")).toThrow("at least 32");
	});
});

describe("sessions", () => {
	beforeEach(() => configure({ ALLOWED_DOMAINS: "example.com" }));

	const signIn = async (email = "owner@example.com") => {
		const who = await person(email);
		const set = await startSession(
			db,
			config,
			new Request("https://issues.example.com/"),
			who,
			"email",
		);
		expect(set).toContain("HttpOnly");
		expect(set).toContain("Secure");
		expect(set).toContain("SameSite=Lax");
		return { who, cookie: set.split(";")[0]! };
	};

	test("the cookie alone answers for five minutes", async () => {
		const { who, cookie } = await signIn();
		await db.delete(sessions);
		const session = await readSession(db, config, requestWith(cookie));
		expect(session).toMatchObject({ userId: who.userId, role: "admin" });
		expect(session!.setCookie).toBeUndefined();
	});

	test("after that, a revoked session is gone", async () => {
		const { cookie } = await signIn();
		await db.delete(sessions);
		minutes(6);
		expect(await readSession(db, config, requestWith(cookie))).toBeNull();
	});

	test("a role change lands at the refresh, with a new cookie", async () => {
		const { who, cookie } = await signIn("jane@example.com");
		await db
			.update(users)
			.set({ role: "viewer" })
			.where(eq(users.id, who.userId));
		minutes(6);
		const session = await readSession(db, config, requestWith(cookie));
		expect(session!.role).toBe("viewer");
		const fresh = session!.setCookie!.split(";")[0]!;
		const again = await readSession(db, config, requestWith(fresh));
		expect(again).toMatchObject({ role: "viewer" });
		expect(again!.setCookie).toBeUndefined();
	});

	test("a turned-off person is signed out at the refresh", async () => {
		const { who, cookie } = await signIn("jane@example.com");
		await db
			.update(users)
			.set({ disabledAt: clock.toISOString() })
			.where(eq(users.id, who.userId));
		minutes(6);
		expect(await readSession(db, config, requestWith(cookie))).toBeNull();
	});

	test("a session cookie on a write from another site counts as none", async () => {
		const { cookie } = await signIn();
		const write = (headers: Record<string, string>) =>
			authenticate(
				db,
				config,
				requestWith(cookie, { method: "POST", headers }),
			);
		expect(await write({ "sec-fetch-site": "cross-site" })).toBeNull();
		expect(await write({ "sec-fetch-site": "same-site" })).toBeNull();
		expect(await write({ origin: "https://evil.example" })).toBeNull();
		expect(await write({ "sec-fetch-site": "same-origin" })).not.toBeNull();
		expect(await write({})).not.toBeNull();
	});
});

describe("admit", () => {
	test("the owner joins as an admin; strangers are refused", async () => {
		expect((await person("OWNER@example.com")).role).toBe("admin");
		await expect(person("stranger@example.com")).rejects.toThrow(
			"stranger@example.com hasn't been invited.",
		);
	});

	test("an invite sets the role and is used up", async () => {
		await db.insert(invites).values({
			email: "omar@example.com",
			role: "viewer",
			invitedBy: "x",
			createdAt: clock.toISOString(),
		});
		expect((await person("omar@example.com")).role).toBe("viewer");
		expect(await db.select().from(invites)).toEqual([]);
	});

	test("an allowed domain joins as a member", async () => {
		configure({ ALLOWED_DOMAINS: "acme.com, @Example.org" });
		expect((await person("a@acme.com")).role).toBe("member");
		expect((await person("b@example.org")).role).toBe("member");
		await expect(person("c@acme.com.evil")).rejects.toThrow();
	});

	test("an account at a provider links to the person with its address", async () => {
		const owner = await person("owner@example.com");
		const github = (email: string) =>
			admit(db, config, {
				method: "github",
				subject: "42",
				email,
				name: "Owner",
				avatarUrl: null,
			});
		expect((await github("owner@example.com")).userId).toBe(owner.userId);
		// Later sign-ins go by the account, even after its address changes.
		expect((await github("new@example.com")).userId).toBe(owner.userId);
		expect(await db.select().from(identities)).toHaveLength(1);
	});

	test("a turned-off person is refused, except the owner", async () => {
		await db.insert(invites).values({
			email: "omar@example.com",
			role: "admin",
			invitedBy: "x",
			createdAt: clock.toISOString(),
		});
		const omar = await person("omar@example.com");
		const owner = await person("owner@example.com");
		await db
			.update(users)
			.set({ disabledAt: clock.toISOString(), role: "viewer" });
		await expect(person("omar@example.com")).rejects.toThrow("turned off");
		expect(await person("owner@example.com")).toEqual({
			userId: owner.userId,
			role: "admin",
		});
		expect(omar.role).toBe("admin");
	});

	test("locally, the first person is an admin and the rest members", async () => {
		configure({ OWNER_EMAIL: "" });
		const local = (email: string) =>
			admit(db, config, {
				method: "local",
				subject: email,
				email,
				name: "",
				avatarUrl: null,
			});
		expect((await local("a@example.com")).role).toBe("admin");
		expect((await local("b@example.com")).role).toBe("member");
		await expect(person("c@example.com")).rejects.toThrow();
	});
});

describe("email codes", () => {
	const start = (email: string) =>
		at("/api/auth/email/start", json({ email }));
	const verify = (email: string, code: string) =>
		at("/api/auth/email/verify", json({ email, code }));
	const codeIn = (message: EmailMessage) =>
		/code is ([A-Z0-9]{6})/.exec(message.text)![1]!;

	test("sends only to addresses that may sign in, saying the same", async () => {
		const stranger = await start("stranger@example.com");
		const owner = await start("owner@example.com");
		expect(await stranger.json()).toEqual(await owner.json());
		expect(mail.map((m) => m.to)).toEqual(["owner@example.com"]);
	});

	test("a right code signs in once", async () => {
		await start("owner@example.com");
		const response = await verify("owner@example.com", codeIn(mail[0]!));
		expect(response.status).toBe(200);
		expect(cookieOf(response)).toBeDefined();
		const again = await verify("owner@example.com", codeIn(mail[0]!));
		expect(again.status).toBe(422);
	});

	test("five wrong guesses use the code up, even in parallel", async () => {
		await start("owner@example.com");
		const wrong = await Promise.all(
			Array.from({ length: 8 }, () =>
				verify("owner@example.com", "AAAAAA"),
			),
		);
		expect(wrong.every((r) => r.status === 422)).toBe(true);
		const [row] = await db.select().from(emailCodes);
		expect(row!.attempts).toBe(5);
		const right = await verify("owner@example.com", codeIn(mail[0]!));
		expect(right.status).toBe(422);
	});

	test("codes expire, and sending is rate limited", async () => {
		await start("owner@example.com");
		expect((await start("owner@example.com")).status).toBe(429);
		minutes(11);
		expect(
			(await verify("owner@example.com", codeIn(mail[0]!))).status,
		).toBe(422);
		for (let i = 0; i < 4; i++) {
			expect((await start("owner@example.com")).status).toBe(200);
			minutes(1);
		}
		expect((await start("owner@example.com")).status).toBe(429);
		minutes(60);
		expect((await start("owner@example.com")).status).toBe(200);
	});

	test("a page on another site can't sign anyone in", async () => {
		await start("owner@example.com");
		const response = await at(
			"/api/auth/email/verify",
			json(
				{ email: "owner@example.com", code: codeIn(mail[0]!) },
				{ "sec-fetch-site": "cross-site" },
			),
		);
		expect(response.status).toBe(403);
	});
});

describe("GitHub sign-in", () => {
	beforeEach(() => {
		configure({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" });
		fakeFetch = async (url, init) => {
			fetched.push({
				url,
				...(init?.body && { body: String(init.body) }),
			});
			if (url.endsWith("/access_token")) {
				return Response.json({ access_token: "gho_x" });
			}
			if (url.endsWith("/user")) {
				return Response.json({
					id: 7,
					login: "owner",
					name: null,
					avatar_url: "https://avatars.example/7",
				});
			}
			return Response.json([
				{ email: "other@example.com", primary: false, verified: true },
				{ email: "owner@example.com", primary: true, verified: true },
			]);
		};
	});

	const begin = async (back = "/WEB") => {
		const response = await at(
			`/api/auth/github/start?return=${encodeURIComponent(back)}`,
		);
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get("location")!);
		return {
			location,
			state: location.searchParams.get("state")!,
			cookie: cookieOf(response, "__Host-oauth")!,
		};
	};

	test("round-trips with state and PKCE, then goes back", async () => {
		const { location, state, cookie } = await begin();
		expect(location.origin + location.pathname).toBe(
			"https://github.com/login/oauth/authorize",
		);
		expect(location.searchParams.get("code_challenge_method")).toBe("S256");
		const done = await at(
			`/api/auth/github/callback?code=c&state=${state}&extra=1`,
			{ headers: { cookie } },
		);
		expect(done.status).toBe(302);
		expect(done.headers.get("location")).toBe("/WEB");
		expect(cookieOf(done)).toBeDefined();
		expect(fetched[0]!.body).toContain("code_verifier=");
		const [owner] = await db.select().from(users);
		expect(owner).toMatchObject({
			email: "owner@example.com",
			name: "owner",
			role: "admin",
		});
	});

	test("a callback without its state is refused", async () => {
		const { cookie } = await begin();
		const forged = await at("/api/auth/github/callback?code=c&state=nope", {
			headers: { cookie },
		});
		expect(forged.headers.get("location")).toStartWith("/sign-in?error=");
		const bare = await at("/api/auth/github/callback?code=c&state=x");
		expect(bare.headers.get("location")).toStartWith("/sign-in?error=");
		expect(await db.select().from(users)).toEqual([]);
	});

	test("never sends anyone off-site afterwards", async () => {
		for (const back of [
			"//evil.example",
			"https://evil.example",
			"/\\evil",
		]) {
			const { state, cookie } = await begin(back);
			const done = await at(
				`/api/auth/github/callback?code=c&state=${state}`,
				{ headers: { cookie } },
			);
			expect(done.headers.get("location")).toBe("/");
		}
	});
});

describe("people", () => {
	let adminCookie: string;

	beforeEach(async () => {
		await start();
		async function start() {
			const who = await person("owner@example.com", "Owner");
			const set = await startSession(
				db,
				config,
				new Request("https://issues.example.com/"),
				who,
				"email",
			);
			adminCookie = set.split(";")[0]!;
		}
	});

	const api = (method: string, path: string, body?: unknown) =>
		at(`/api/v1${path}`, {
			method,
			headers: {
				cookie: adminCookie,
				...(body !== undefined && {
					"content-type": "application/json",
				}),
			},
			...(body !== undefined && { body: JSON.stringify(body) }),
		});

	test("invite, list, change roles, keep an admin", async () => {
		expect(
			(
				await api("POST", "/people/invites", {
					email: "Omar@Example.com",
				})
			).status,
		).toBe(200);
		expect(
			(await body(await api("GET", "/people/invites"))).invites,
		).toEqual([
			expect.objectContaining({
				email: "omar@example.com",
				role: "member",
			}),
		]);
		const omar = await person("omar@example.com", "Omar");
		const people = (await body(await api("GET", "/people"))).people;
		expect(people.map((p: { name: string }) => p.name)).toEqual([
			"Omar",
			"Owner",
		]);

		const owner = people.find((p: { name: string }) => p.name === "Owner");
		const demote = await api("PATCH", `/people/${owner.id}`, {
			role: "member",
		});
		expect(demote.status).toBe(409);
		expect((await body(demote)).detail).toContain("the owner");

		const promoted = await api("PATCH", `/people/${omar.userId}`, {
			role: "admin",
		});
		expect((await body(promoted)).role).toBe("admin");
		const off = await api("PATCH", `/people/${omar.userId}`, {
			disabled: true,
		});
		expect((await body(off)).disabled).toBe(true);
	});

	test("turning someone off ends their sessions", async () => {
		await db.insert(invites).values({
			email: "omar@example.com",
			role: "member",
			invitedBy: "x",
			createdAt: clock.toISOString(),
		});
		const omar = await person("omar@example.com");
		await startSession(
			db,
			config,
			new Request("https://issues.example.com/"),
			omar,
			"email",
		);
		await api("PATCH", `/people/${omar.userId}`, { disabled: true });
		const left = await db
			.select()
			.from(sessions)
			.where(eq(sessions.userId, omar.userId));
		expect(left).toEqual([]);
	});

	test("a member can read people but not manage them", async () => {
		configure({ ALLOWED_DOMAINS: "example.com" });
		const omar = await person("omar@example.com");
		const set = await startSession(
			db,
			config,
			new Request("https://issues.example.com/"),
			omar,
			"email",
		);
		adminCookie = set.split(";")[0]!;
		expect((await api("GET", "/people")).status).toBe(200);
		expect((await api("GET", "/people/invites")).status).toBe(403);
	});
});
