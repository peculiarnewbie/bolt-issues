import { beforeEach, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import { coreMigrations, migrate } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import {
	authMigrations,
	authenticateToken,
	createToken,
	hostSignIn,
	type HostSignIn,
} from "@bolt-issues/auth";
import { gitMigrations } from "@bolt-issues/git";
import { MockArtifactsBinding } from "@bolt-issues/git/testing";
import { resetAuthConfig } from "../src/auth-config";
import type { Env } from "../src/env";
import { app } from "../src/full-app";
import { handleGitRawRequest } from "../src/git-http";
import { permissionTable } from "../src/grants";
import { services, useServices } from "../src/services";
import { checkSignIn } from "../src/sign-in";

let env: Env;
let cookie: string;
let artifacts: MockArtifactsBinding;
const origin = "http://localhost";

const start = (extra: Partial<Env> = {}) => {
	resetAuthConfig();
	env = { ...env, ...extra };
	useServices({ env, db: drizzle(env.DB), waitUntil() {}, poke() {} });
};

beforeEach(async () => {
	const DB = testD1();
	await migrate(DB, [...coreMigrations, ...authMigrations, ...gitMigrations]);
	artifacts = new MockArtifactsBinding();
	env = {
		DB,
		SYNC_ROOM: {},
		ARTIFACTS: artifacts,
		AUTH_SECRET: "a".repeat(32),
		LOCAL_SIGN_IN: "true",
		OWNER_EMAIL: "jane@example.com",
	} as unknown as Env;
	start();
	const signedIn = await call(
		"POST",
		"/api/auth/local",
		{},
		{
			email: "jane@example.com",
			name: "Jane",
		},
	);
	cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
});

/** The Worker's order: the gate, Git, then the routes. */
async function call(
	method: string,
	path: string,
	headers: Record<string, string>,
	body?: unknown,
	base = origin,
) {
	const request = new Request(base + path, {
		method,
		headers: {
			...headers,
			...(body !== undefined && { "content-type": "application/json" }),
		},
		...(body !== undefined && { body: JSON.stringify(body) }),
	});
	return (
		(await checkSignIn(services(), request)) ??
		(await handleGitRawRequest(services(), request)) ??
		app.handle(request)
	);
}
const json = async (response: Response) => (await response.json()) as any;
const make = async (...scopes: string[]) =>
	(await json(
		await call(
			"POST",
			"/api/v1/me/tokens",
			{ cookie },
			{
				name: "Build agent",
				scopes,
			},
		),
	)) as { id: string; token: string };
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test("a token works across the API, is named in history and stops when revoked", async () => {
	const offered = await json(
		await call("GET", "/api/v1/me/tokens", { cookie }),
	);
	const names = offered.grantable.map((g: { name: string }) => g.name);
	expect(names).toContain("repos.write");
	expect(names).not.toContain("people.admin");

	const { id, token } = await make("issues.read", "issues.write");
	const as = bearer(token);
	expect(await json(await call("GET", "/api/v1/me", as))).toMatchObject({
		email: "jane@example.com",
		credential: "token",
		label: "Build agent",
		permissions: ["issues.read", "issues.write"],
	});
	await call(
		"POST",
		"/api/v1/teams",
		{ cookie },
		{ key: "WEB", name: "Web" },
	);
	expect(
		(await call("POST", "/api/v1/teams", as, { key: "OPS", name: "Ops" }))
			.status,
	).toBe(403);
	const issue = await json(
		await call("POST", "/api/v1/issues", as, {
			team: "WEB",
			title: "Fix search",
		}),
	);
	const comment = await call(
		"POST",
		`/api/v1/issues/${issue.key}/comments`,
		as,
		{
			body: "Done",
		},
	);
	expect(comment.status).toBe(200);
	expect(
		await json(
			await call("GET", `/api/v1/issues/${issue.key}/comments`, {
				cookie,
			}),
		),
	).toMatchObject([{ label: "Build agent", via: "token" }]);

	// It can't manage tokens, so revoking it is the end of it.
	for (const [method, path, body] of [
		["GET", "/api/v1/me/tokens"],
		["POST", "/api/v1/me/tokens", { name: "x", scopes: ["issues.read"] }],
		["DELETE", `/api/v1/me/tokens/${id}`],
	] as const)
		expect((await call(method, path, as, body)).status).toBe(403);

	const retry = { cookie, "mutation-id": "revoke-1" };
	for (let i = 0; i < 2; i++)
		expect(
			(await call("DELETE", `/api/v1/me/tokens/${id}`, retry)).status,
		).toBe(200);
	const dead = await call("GET", "/api/v1/me", { ...as, cookie });
	expect(dead.status).toBe(401);
	expect((await json(dead)).detail).toContain("revoked");
});

test("a retried creation makes one token and never stores it", async () => {
	const body = { name: "Agent", scopes: ["issues.read"] };
	const headers = { cookie, "mutation-id": "make-1" };
	const send = () => call("POST", "/api/v1/me/tokens", headers, body);
	const first = await send();
	expect(first.headers.get("cache-control")).toBe("no-store");
	const made = await json(first);
	expect(await json(await send())).toEqual({ ...made, token: null });
	expect(
		(await json(await call("GET", "/api/v1/me/tokens", { cookie }))).tokens,
	).toHaveLength(1);
	for (const table of ["mutation_receipts", "tokens"]) {
		const { results } = await env.DB.prepare(
			`SELECT * FROM ${table}`,
		).all();
		expect(results.length).toBeGreaterThan(0);
		expect(JSON.stringify(results)).not.toContain(made.token);
	}
});

test("Git asks for a credential, takes a token as the password and ignores cookies", async () => {
	const repo = await json(
		await call("POST", "/api/v1/repos", { cookie }, { name: "web" }),
	);
	expect(repo.cloneUrl).toBe(`${origin}/api/git/web.git`);
	const path = (service: string) =>
		`/api/git/web.git/info/refs?service=${service}`;
	const git = (service: string, headers: Record<string, string>) => {
		const request = new Request(origin + path(service), { headers });
		return handleGitRawRequest(services(), request, async (forwarded) => {
			expect(forwarded.headers.get("authorization")).toStartWith(
				"Bearer art_",
			);
			return new Response("refs");
		}) as Promise<Response>;
	};
	const basic = (secret: string) => ({
		authorization: `Basic ${btoa(`git:${secret}`)}`,
	});
	for (const headers of [{}, { cookie }, basic("nope"), basic("bolt_pr_0")]) {
		const asked = await git("git-upload-pack", headers as {});
		expect(asked.status).toBe(401);
		expect(asked.headers.get("www-authenticate")).toStartWith("Basic");
	}
	const reader = await make("repos.read");
	expect((await git("git-upload-pack", basic(reader.token))).status).toBe(
		200,
	);
	expect((await git("git-receive-pack", basic(reader.token))).status).toBe(
		403,
	);
	const writer = await make("repos.read", "repos.write");
	expect((await git("git-receive-pack", bearer(writer.token))).status).toBe(
		200,
	);
	const issuesOnly = await make("issues.read");
	expect((await git("git-upload-pack", basic(issuesOnly.token))).status).toBe(
		403,
	);
});

test("behind Access, paths made public take tokens and Git, and nothing else", async () => {
	const { token } = await make("issues.read");
	const policy = {
		issuer: "https://acme.cloudflareaccess.com",
		audience: "a".repeat(64),
		ownerEmail: "jane@example.com",
		hostname: "issues.example.com",
		readers: [],
	};
	start({ ACCESS_POLICY: JSON.stringify(policy) } as Partial<Env>);
	const at = (
		path: string,
		headers: Record<string, string>,
		base = "https://issues.example.com",
	) => call("GET", path, headers, undefined, base);

	expect((await at("/api/v1/me", bearer(token))).status).toBe(200);
	for (const path of ["/api/v1/me", "/api/v1/meta", "/openapi.json"]) {
		expect((await at(path, {})).status).toBe(401);
		expect((await at(path, { cookie })).status).toBe(401);
		expect((await at(path, bearer("bolt_pat_wrong"))).status).toBe(401);
	}
	// Another hostname would skip Access altogether.
	expect(
		(await at("/api/v1/me", bearer(token), "https://x.workers.dev")).status,
	).toBe(401);
	const asked = await at(
		"/api/git/web.git/info/refs?service=git-upload-pack",
		{},
	);
	expect(asked.status).toBe(401);
	expect(asked.headers.get("www-authenticate")).toStartWith("Basic");
	expect(
		(
			await call(
				"POST",
				"/api/auth/local",
				bearer(token),
				{},
				"https://issues.example.com",
			)
		).status,
	).toBe(401);

	// Access admits one owner. Someone else's token stops when that changes.
	await env.DB.prepare("UPDATE tokens SET last_used_at = NULL").run();
	start({
		ACCESS_POLICY: JSON.stringify({
			...policy,
			ownerEmail: "eli@example.com",
		}),
	} as Partial<Env>);
	expect((await at("/api/v1/me", bearer(token))).status).toBe(403);
});

test("a host is asked about a token's owner, and tokens are off when it can't be", async () => {
	const { db } = services();
	const roles = new Map([["acct-1", "member" as "member" | "viewer"]]);
	const host: HostSignIn = {
		name: "ACME",
		issuer: "https://auth.example.com",
		roles: "host",
		identify: async () => ({
			subject: "acct-1",
			email: "sam@example.com",
			role: "admin",
		}),
		lookUp: async (subject) => {
			const role = roles.get(subject);
			return role ? { role } : null;
		},
		signInUrl: () => "https://auth.example.com",
	};
	const permissions = permissionTable(env);
	const adapter = hostSignIn({ db, permissions }, host);
	const found = await adapter.authenticate(new Request(origin));
	const { userId } = (found as { actor: { userId: string } }).actor;
	const context = { permissions, recheck: adapter.recheck! };
	const { token } = await createToken(db, context, userId, {
		name: "Agent",
		scopes: ["issues.write", "teams.admin"],
	});
	// Demoted at the host without ever coming back here.
	const used = await authenticateToken(db, context, token);
	expect([...used.actor!.permissions]).toEqual(["issues.write"]);

	roles.clear();
	await env.DB.prepare("UPDATE tokens SET last_used_at = NULL").run();
	expect(await authenticateToken(db, context, token)).toMatchObject({
		refused: expect.stringContaining("turned off"),
	});

	const { lookUp: _, ...silent } = host;
	const { noTokens } = hostSignIn({ db, permissions }, silent);
	await expect(
		createToken(db, { permissions, noTokens: noTokens! }, userId, {
			name: "Agent",
			scopes: ["issues.read"],
		}),
	).rejects.toThrow("Tokens are off here");
});
