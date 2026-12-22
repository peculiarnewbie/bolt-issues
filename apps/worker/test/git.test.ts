import { beforeEach, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import { checkContract } from "@bolt-issues/api";
import { coreMigrations, migrate } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { authMigrations } from "@bolt-issues/auth";
import { gitMigrations, gitRoutes } from "@bolt-issues/git";
import { MockArtifactsBinding } from "@bolt-issues/git/testing";
import { resetAuthConfig } from "../src/auth-config";
import type { Env } from "../src/env";
import { app as fullApp } from "../src/app";
import { application, auth } from "../src/application";
import { handleGitRawRequest } from "../src/git-http";
import { services, useServices } from "../src/services";

const gitApp = application(gitRoutes({ auth, services }), ["git"]);
let cookie = "";
let artifacts: MockArtifactsBinding;

const setupEnv = async (withArtifacts = true) => {
	const d1 = testD1();
	await migrate(d1, [...coreMigrations, ...authMigrations, ...gitMigrations]);
	resetAuthConfig();
	artifacts = new MockArtifactsBinding();
	useServices({
		env: {
			DB: d1,
			SYNC_ROOM: {},
			...(withArtifacts && { ARTIFACTS: artifacts }),
			AUTH_SECRET: "a".repeat(32),
			LOCAL_SIGN_IN: "true",
		} as unknown as Env,
		db: drizzle(d1),
		waitUntil: () => {},
		poke: () => {},
	});
};

const req = (
	appInstance: typeof fullApp | typeof gitApp,
	method: string,
	path: string,
	body?: unknown,
) =>
	appInstance.handle(
		new Request(`http://localhost${path}`, {
			method,
			headers: {
				cookie,
				...(body !== undefined && {
					"content-type": "application/json",
				}),
			},
			...(body !== undefined && { body: JSON.stringify(body) }),
		}),
	);

beforeEach(async () => {
	await setupEnv(true);
	const signedIn = await req(fullApp, "POST", "/api/auth/local", {
		email: "jane@example.com",
		name: "Jane",
	});
	cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
});

test("both gitApp and fullApp satisfy the API contract", () => {
	expect(checkContract(gitApp)).toEqual([]);
	expect(checkContract(fullApp)).toEqual([]);
});

test("/api/v1/meta reports git only when ARTIFACTS is bound", async () => {
	const withBoth = (await (
		await req(fullApp, "GET", "/api/v1/meta")
	).json()) as { modules: string[] };
	expect(withBoth.modules).toEqual(["issues", "git"]);

	const gitOnly = (await (
		await req(gitApp, "GET", "/api/v1/meta")
	).json()) as { modules: string[] };
	expect(gitOnly.modules).toEqual(["git"]);

	await setupEnv(false);
	const noArtifacts = (await (
		await req(fullApp, "GET", "/api/v1/meta")
	).json()) as { modules: string[] };
	expect(noArtifacts.modules).toEqual(["issues"]);
});

test("full HTTP round-trip for repos, code, PRs, reviews, and /api/artifacts proxy auth", async () => {
	const created = await req(fullApp, "POST", "/api/v1/repos", {
		name: "web",
		description: "ACME web",
	});
	expect(created.status).toBe(200);
	const repoJson = (await created.json()) as { name: string };
	expect(repoJson.name).toBe("web");

	const base = artifacts
		.repo("web")
		.commit({ "index.ts": "export const v = 1;\n" }, "Initial");

	// Index and browse over HTTP
	const idx = await req(fullApp, "POST", "/api/v1/repos/web/index", {});
	expect(idx.status).toBe(200);
	expect(await idx.json()).toEqual({ indexed: 1, pending: 0 });

	const file = await req(
		fullApp,
		"GET",
		"/api/v1/repos/web/file?path=index.ts",
	);
	expect(file.status).toBe(200);
	expect(await file.json()).toMatchObject({
		path: "index.ts",
		text: "export const v = 1;\n",
	});

	// Open PR over HTTP
	const prRes = await req(fullApp, "POST", "/api/v1/repos/web/pulls", {
		title: "Update v",
	});
	expect(prRes.status).toBe(200);
	expect(await prRes.json()).toMatchObject({
		repo: "web",
		number: 1,
		baseCommit: base,
	});

	// /api/artifacts proxy requires authentication & repos.read
	const unauth = await handleGitRawRequest(
		services(),
		new Request("http://localhost/api/artifacts/namespaces/default/repos"),
	);
	expect(unauth?.status).toBe(401);

	const authed = await handleGitRawRequest(
		services(),
		new Request("http://localhost/api/artifacts/namespaces/default/repos", {
			headers: { cookie },
		}),
	);
	expect(authed?.status).toBe(200);
	const body = (await authed!.json()) as {
		result: { name: string }[];
	};
	expect(body.result.map((r) => r.name)).toEqual(["web"]);
});
