import { test, expect } from "bun:test";
import {
	createLocalJWKSet,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWTPayload,
} from "jose";
import { drizzle } from "drizzle-orm/d1";
import { migrate, coreMigrations, users } from "@kuau/core";
import { testD1 } from "@kuau/core/testing";
import { authMigrations } from "@kuau/auth";
import { accessActor, accessGate } from "../src/access";
import { accessPolicy } from "../src/access-policy";
import { parseInstall } from "../install";
import { useServices, services } from "../src/services";
import { app } from "../src/app";
import type { Env } from "../src/env";

const policy = accessPolicy({
	issuer: "https://acme.cloudflareaccess.com",
	audience: "a".repeat(64),
	ownerEmail: "jane@example.com",
	hostname: "issues.example.com",
	readers: ["build.access"],
});
const { privateKey, publicKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
	keys: [{ ...(await exportJWK(publicKey)), kid: "one" }],
});
const authorize = accessGate(policy, keys);
const now = Math.floor(Date.now() / 1000);
function sign(overrides: JWTPayload = {}) {
	return new SignJWT({
		iss: policy.issuer,
		aud: [policy.audience],
		iat: now,
		exp: now + 600,
		type: "app",
		sub: "person",
		email: policy.ownerEmail,
		...overrides,
	})
		.setProtectedHeader({ alg: "RS256", kid: "one" })
		.sign(privateKey);
}
const request = (
	jwt: string,
	path = "/api/v1/me",
	method = "GET",
	extra: Record<string, string> = {},
) =>
	new Request("https://" + policy.hostname + path, {
		method,
		headers: { "cf-access-jwt-assertion": jwt, ...extra },
	});
async function setup() {
	const DB = testD1();
	await migrate(DB, [...coreMigrations, ...authMigrations]);
	useServices({
		env: {
			DB,
			SYNC_ROOM: {},
			ACCESS_POLICY: JSON.stringify(policy),
		} as Env,
		db: drizzle(DB),
		waitUntil() {},
		poke() {},
	});
	return services();
}
test("without a session, Access lets only reads of files reach media", async () => {
	const svc = await setup();
	const visit = (path: string, method = "GET") =>
		new Request("https://" + policy.hostname + path, { method });
	expect(await authorize(svc, visit("/media/web/a.png"))).toBeUndefined();
	expect(
		await authorize(svc, visit("/_app/x/votes", "POST")),
	).toBeUndefined();
	const bad = [visit("/media/web/a.png", "PUT"), visit("/media"), visit("/")];
	for (const req of bad)
		expect((await authorize(svc, req))?.status).toBe(401);
	// The assertion is still checked where there is one.
	expect(
		(await authorize(svc, request("bad", "/media/web/a.png")))?.status,
	).toBe(401);
});

test("Access and a custom domain can't be combined", async () => {
	const install = {
		name: "issues",
		accountId: "a".repeat(32),
		access: { ...policy, hostname: "issues.acme.workers.dev" },
	};
	const parsed = parseInstall(install);
	expect(parsed.access).toEqual(install.access);
	expect(() =>
		parseInstall({ ...install, publicHostname: "issues.example.com" }),
	).toThrow("Remove publicHostname");
	const own = {
		name: "issues",
		accountId: "a".repeat(32),
		ownerEmail: "jane@example.com",
	};
	expect(
		parseInstall({ ...own, publicHostname: "issues.example.com" })
			.publicHostname,
	).toBe("issues.example.com");
	for (const publicHostname of [
		"*.example.com",
		"https://example.com",
		"example.com/app",
		"issues.acme.workers.dev",
	])
		expect(() => parseInstall({ ...own, publicHostname })).toThrow(
			"exact custom domain",
		);
	const gate = accessGate(parsed.access!, keys);
	const svc = await setup();
	const req = request(await sign());
	expect((await gate(svc, req))?.status).toBe(401);
	expect(accessActor(req)).toBeNull();
});

test("Access verifies the signature, issuer, audience, validity, origin and explicit mapping before admission", async () => {
	const svc = await setup();
	const good = await sign();
	for (const invalid of [
		"",
		good + ".bad",
		await sign({ iss: "https://other.cloudflareaccess.com" }),
		await sign({ aud: "other" }),
		await sign({ exp: now - 1 }),
		await sign({ nbf: now + 100 }),
		await sign({ type: "org" }),
		await sign({ iat: now + 90 }),
	]) {
		const req = request(invalid, "/api/v1/me", "GET", {
			"cf-access-authenticated-user-email": policy.ownerEmail,
		});
		expect((await authorize(svc, req))?.status).toBe(401);
		expect(accessActor(req)).toBeNull();
	}
	for (const claims of [
		{ sub: "" },
		{ email: "eli@example.com" },
		{ common_name: "unmapped.access" },
		{ service_token_id: "unmapped" },
	]) {
		expect(
			(await authorize(svc, request(await sign(claims))))?.status,
		).toBe(403);
	}
	const origin = "https://other.example.com";
	for (const req of [
		request(good, "/api/v1/issues", "POST", { origin }),
		request(good, "/api/v1/sync/teams/WEB/live", "GET", {
			origin,
			upgrade: "websocket",
		}),
	]) {
		expect((await authorize(svc, req))?.status).toBe(403);
	}
	expect(
		(await authorize(svc, request(good, "/api/auth/local", "POST")))
			?.status,
	).toBe(404);
	expect(await svc.db.select().from(users)).toHaveLength(0);
});
test("owner persists across assertions, restricted credentials cannot write or borrow an owner identity", async () => {
	const svc = await setup();
	const req = request(await sign());
	expect(await authorize(svc, req)).toBeUndefined();
	const me = (await (await app.handle(req)).json()) as {
		id: string;
		permissions: string[];
	};
	expect(me.permissions).toContain("teams.admin");
	const refreshed = request(await sign({ iat: now + 1 }));
	await authorize(svc, refreshed);
	expect(accessActor(refreshed)?.actor.userId).toBe(me.id);
	expect(
		(await authorize(svc, request(await sign({ sub: "another" }))))?.status,
	).toBe(403);
	const token = await sign({ sub: "", common_name: "build.access" });
	const reader = request(token);
	expect(await authorize(svc, reader)).toBeUndefined();
	const agent = (await (await app.handle(reader)).json()) as {
		id: string;
		permissions: string[];
	};
	expect(agent.permissions).toEqual(["issues.read"]);
	expect(agent.id).not.toBe(me.id);
	expect(
		(await authorize(svc, request(token, "/api/v1/teams", "POST")))?.status,
	).toBe(403);
	expect(
		(await authorize(svc, request(token, "/api/v1/teams/WEB/view", "PUT")))
			?.status,
	).toBe(403);
	await svc.db.update(users).set({ disabledAt: new Date().toISOString() });
	expect((await authorize(svc, request(await sign())))?.status).toBe(403);
});
