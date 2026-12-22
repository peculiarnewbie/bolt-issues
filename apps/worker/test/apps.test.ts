import { beforeEach, expect, test } from "bun:test";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { appSessions, appsMigrations } from "@bolt-issues/apps";
import type { AppRunnerStub, OpenApp } from "@bolt-issues/apps";
import { authMigrations } from "@bolt-issues/auth";
import { coreMigrations, migrate, users } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { gitMigrations } from "@bolt-issues/git";
import { MockArtifactsBinding } from "@bolt-issues/git/testing";
import { MockR2 } from "@bolt-issues/media/testing";
import { selectTools } from "../../selection";
import { app } from "../src/app";
import { handleAppRequest } from "../src/app-http";
import { resetAuthConfig } from "../src/auth-config";
import type { Env } from "../src/env";
import { services, useServices } from "../src/services";

// The runner itself needs workerd: scripts/apps.mjs covers it there.

const origin = "http://localhost";
let artifacts: MockArtifactsBinding;
let db: DrizzleD1Database;
let r2: MockR2;
let opened: OpenApp[];
let removed: string[];
let asked: Request[];
let answer: () => Response;

const page = { "public/index.html": "<h1>Hi</h1>" };
const served = { ...page, "server/index.js": "export class App {}" };

type Options = {
	method?: string;
	body?: unknown;
	headers?: Record<string, string>;
};
const call = (path: string, { method, body, headers }: Options = {}) =>
	app.handle(
		new Request(origin + "/api" + path, {
			method: method ?? (body ? "POST" : "GET"),
			headers: { "content-type": "application/json", ...headers },
			...(body !== undefined && { body: JSON.stringify(body) }),
		}),
	);
const json = async <T>(
	response: Response | Promise<Response>,
	status = 200,
) => {
	const body = (await (await response).json()) as T;
	expect((await response).status, JSON.stringify(body)).toBe(status);
	return body;
};
/** Someone signed in, by the header that carries their cookie. */
async function person(name: string) {
	const response = await call("/auth/local", {
		body: { email: `${name.toLowerCase()}@example.com`, name },
	});
	return { cookie: response.headers.get("set-cookie")!.split(";")[0]! };
}
type Opened = {
	url: string | null;
	commit: string | null;
	expiresAt: string;
	problems: string[];
};
const open = (headers: Record<string, string>, body = {}) =>
	json<Opened>(call("/v1/apps/lunch/open", { body, headers }));
const visit = (url: string, init?: RequestInit) =>
	handleAppRequest(services(), new Request(url, init)) as Promise<Response>;
const push = (files: Record<string, string>, ref?: string) =>
	artifacts.repo("lunch").commit(files, "Change", ref ? { ref } : {});

let jane: Record<string, string>;

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, [
		...coreMigrations,
		...authMigrations,
		...gitMigrations,
		...appsMigrations,
	]);
	resetAuthConfig();
	db = drizzle(d1);
	r2 = new MockR2();
	artifacts = new MockArtifactsBinding();
	opened = [];
	removed = [];
	asked = [];
	answer = () => new Response("ok");
	const runner: AppRunnerStub = {
		open: async (input) => void opened.push(input),
		fetch: async (request) => {
			asked.push(request);
			return answer();
		},
		logs: async (data) => [{ at: "", level: "log", message: data }],
		remove: async (id) => void removed.push(id),
	};
	useServices({
		env: {
			DB: d1,
			ARTIFACTS: artifacts,
			APPS: r2.binding,
			APP_RUNNER: {
				idFromName: (name: string) => name,
				get: () => runner,
			},
			LOADER: {},
			AUTH_SECRET: "a".repeat(32),
			LOCAL_SIGN_IN: "true",
		} as unknown as Env,
		db,
		waitUntil: () => {},
		poke: () => {},
	});
	// The first person is an admin, so Jane is made one of the others.
	await person("Admin");
	jane = await person("Jane");
	await db
		.update(users)
		.set({ role: "member" })
		.where(eq(users.email, "jane@example.com"));
	await json(call("/v1/apps", { body: { name: "lunch" }, headers: jane }));
});

test("apps need Git", () => {
	expect(selectTools("git,apps")).toEqual(["git", "apps"]);
	expect(() => selectTools("issues,apps")).toThrow(/Add git/);
});

test("a member makes an app whose repository takes pushes to main", async () => {
	const { apps } = await json<{ apps: { title: string }[] }>(
		call("/v1/apps", { headers: jane }),
	);
	expect(apps).toMatchObject([{ name: "lunch", title: "Lunch" }]);
	expect(
		await json(call("/v1/repos/lunch", { headers: jane })),
	).toMatchObject({ requiredApprovals: 0, access: "maintainer" });
	await json(
		call("/v1/apps", { body: { name: "lunch" }, headers: jane }),
		409,
	);
	expect(await open(jane)).toMatchObject({ url: null, commit: null });
});

test("an address needs no cookie, and serves only what's public", async () => {
	const commit = push({ ...served, "README.md": "secret" });
	const { url } = await open(jane);
	expect(opened).toMatchObject([
		{ data: "live", server: { entry: "server/index.js" } },
	]);
	const index = await visit(url!);
	expect(await index.text()).toBe("<h1>Hi</h1>");
	const policy = index.headers.get("content-security-policy")!;
	expect(policy).toStartWith("sandbox allow-scripts");
	expect(policy).not.toContain("allow-same-origin");
	expect(policy).toContain(`connect-src ${url} ws://localhost/_app/`);
	expect(await (await visit(url + "__me")).json()).toMatchObject({
		name: "Jane",
		role: "member",
	});
	expect((await visit(url + "__media/web/a.png")).status).toBe(404);

	const etag = index.headers.get("etag")!;
	const again = await visit(url!, { headers: { "if-none-match": etag } });
	expect(again.status).toBe(304);
	const past = await visit(url!, { headers: { range: "bytes=99-" } });
	expect(past.status).toBe(416);

	// Not a file, so it's for the server.
	expect(await (await visit(url + "README.md")).text()).toBe("ok");
	expect((await visit(url!.replace(/.\/$/, "/"))).status).toBe(403);
	expect((await visit(origin + "/_app/")).status).toBe(403);
	expect((await visit(origin + "/_app/%00/x")).status).toBe(403);
	expect((await open(jane, { version: commit })).commit).toBe(commit);
	expect(opened.at(-1)?.data).toBe(commit);
});

test("a server's answer can't act on this site", async () => {
	push(served);
	const { url } = await open(jane);
	answer = () =>
		new Response("x", {
			headers: {
				"set-cookie": "session=stolen",
				"clear-site-data": '"*"',
				"content-security-policy": "default-src *",
				"content-type": "text/html",
			},
		});
	const response = await visit(url + "page", {
		method: "POST",
		body: "x",
		headers: {
			cookie: "session=mine",
			authorization: "Bearer token",
			"x-user-role": "admin",
			"cf-access-jwt-assertion": "jwt",
		},
	});
	expect(response.headers.get("set-cookie")).toBeNull();
	expect(response.headers.get("clear-site-data")).toBeNull();
	expect(response.headers.get("content-type")).toBe("text/html");
	expect(response.headers.get("content-security-policy")).toStartWith(
		"sandbox",
	);
	const [request] = asked;
	expect(request!.url).toBe("https://app/page");
	expect(await request!.text()).toBe("x");
	expect(Object.fromEntries(request!.headers)).toMatchObject({
		"x-user-role": "member",
		"x-user-email": "jane@example.com",
		"x-app-data": "live",
	});
	for (const name of ["cookie", "authorization", "cf-access-jwt-assertion"])
		expect(request!.headers.get(name), name).toBeNull();

	answer = () =>
		new Response(null, { status: 302, headers: { location: "/next?a=1" } });
	const inside = await visit(url + "go");
	expect(origin + inside.headers.get("location")).toBe(url + "next?a=1");
	answer = () =>
		new Response(null, {
			status: 302,
			headers: { location: "https://example.com/" },
		});
	expect((await visit(url + "go")).status).toBe(502);
});

test("an address ends with its time, its person's account or its app", async () => {
	push(page);
	const end = async (change: () => Promise<unknown>) => {
		const { url } = await open(jane);
		await change();
		return (await visit(url!)).status;
	};
	expect(
		await end(() =>
			db
				.update(appSessions)
				.set({ expiresAt: new Date(Date.now() - 1).toISOString() }),
		),
	).toBe(403);
	const { url } = await open(jane);
	await db
		.update(users)
		.set({ disabledAt: new Date().toISOString() })
		.where(eq(users.email, "jane@example.com"));
	expect((await visit(url!)).status).toBe(403);
	await db.update(users).set({ disabledAt: null });
	expect(
		await end(() =>
			json(call("/v1/apps/lunch", { method: "DELETE", headers: jane })),
		),
	).toBe(403);
	expect(removed).toHaveLength(1);
	await json(call("/v1/repos/lunch", { headers: jane }));
	// Only a hash of the secret was ever stored.
	expect(JSON.stringify(await db.select().from(appSessions))).not.toContain(
		url!.split("/")[4]!,
	);
});

test("live follows main until someone holds a commit", async () => {
	const first = push(page);
	const second = push({ "public/index.html": "<h1>Two</h1>" });
	const live = async () => (await open(jane)).commit;
	const hold = (pinnedCommit: string | null, status = 200) =>
		json(
			call("/v1/apps/lunch", {
				method: "PATCH",
				body: { pinnedCommit },
				headers: jane,
			}),
			status,
		);
	expect(await live()).toBe(second);
	await hold(first);
	push({ "README.md": "no page" });
	expect(await live()).toBe(first);
	const versions = await json<{ versions: { live: boolean }[] }>(
		call("/v1/apps/lunch/versions?limit=2", { headers: jane }),
	);
	expect(versions).toMatchObject({
		versions: [{ live: false }, { live: false }],
		next: first,
	});
	await hold("f".repeat(40), 404);
	await hold(null);
	expect(await open(jane)).toMatchObject({
		url: null,
		problems: [expect.stringContaining("Add public/index.html")],
	});
	const [broken] = (
		await json<{ versions: { hash: string }[] }>(
			call("/v1/apps/lunch/versions", { headers: jane }),
		)
	).versions;
	expect(await hold(broken!.hash, 409)).toMatchObject({
		detail: expect.stringContaining("can't go live"),
	});
});

test("only a repository's maintainers change its app", async () => {
	const first = push(page);
	const bob = await person("Bob");
	const change = (path: string, method: string, body?: unknown) =>
		call(path, { method, headers: bob, ...(body ? { body } : {}) });
	await json(change("/v1/apps/lunch", "PATCH", { pinnedCommit: first }), 403);
	await json(change("/v1/apps/lunch", "DELETE"), 403);
	expect(await json(change("/v1/apps/lunch", "GET"))).toMatchObject({
		canManage: false,
	});
	expect((await open(bob)).url).not.toBeNull();

	await json(call("/v1/apps/lunch", { method: "DELETE", headers: jane }));
	const again = { name: "lunch", existingRepo: true };
	await json(change("/v1/apps", "POST", again), 403);
	await json(call("/v1/apps", { body: again, headers: jane }));
	await json(
		call("/v1/apps", {
			body: { name: "nothing", existingRepo: true },
			headers: jane,
		}),
		404,
	);
});

test("a token opens apps for an hour, and only with apps.read", async () => {
	push(page);
	const token = async (...scopes: string[]) => {
		const { token } = await json<{ token: string }>(
			call("/v1/me/tokens", {
				body: { name: "Build agent", scopes },
				headers: jane,
			}),
		);
		return { authorization: `Bearer ${token}` };
	};
	const { expiresAt } = await open(await token("apps.read"));
	const left = Date.parse(expiresAt) - Date.now();
	expect(left).toBeGreaterThan(3_500_000);
	expect(left).toBeLessThanOrEqual(3_600_000);
	await json(
		call("/v1/apps/lunch/open", {
			body: {},
			headers: await token("repos.read"),
		}),
		403,
	);
	// It may write apps, but not decide what's in this repository.
	await json(
		call("/v1/apps/lunch", {
			method: "PATCH",
			body: { title: "Mine" },
			headers: await token("apps.write"),
		}),
		403,
	);
});
