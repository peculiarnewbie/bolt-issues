import { beforeEach, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import { coreMigrations, migrate } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { authMigrations } from "@bolt-issues/auth";
import { mediaMigrations } from "@bolt-issues/media";
import { MockR2 } from "@bolt-issues/media/testing";
import { app } from "../src/app";
import { resetAuthConfig } from "../src/auth-config";
import type { Env } from "../src/env";
import { handleMediaRequest } from "../src/media-http";
import { services, useServices } from "../src/services";

const origin = "http://localhost";
let cookie = "";
let r2: MockR2;

type Options = {
	method?: string;
	body?: string;
	headers?: Record<string, string>;
	anonymous?: boolean;
};

const headers = ({ anonymous, headers }: Options) => ({
	...(!anonymous && !headers?.authorization && { cookie }),
	...headers,
});

/** A request for a file, as src/worker.ts hands it over. */
async function file(path: string, options: Options = {}) {
	const body = options.body;
	const response = await handleMediaRequest(
		services(),
		new Request(origin + path, {
			method: options.method ?? (body === undefined ? "GET" : "PUT"),
			headers: {
				...(body !== undefined && {
					"content-length": String(body.length),
				}),
				...headers(options),
			},
			...(body !== undefined && { body }),
		}),
	);
	return response!;
}

const call = (path: string, options: Options = {}) =>
	app.handle(
		new Request(origin + "/api" + path, {
			method: options.method ?? (options.body ? "POST" : "GET"),
			headers: {
				"content-type": "application/json",
				"mutation-id": crypto.randomUUID(),
				...headers(options),
			},
			...(options.body && { body: options.body }),
		}),
	);

const json = async <T>(response: Response, status = 200) => {
	const body = (await response.json()) as T;
	expect(response.status, JSON.stringify(body)).toBe(status);
	return body;
};

const token = async (...scopes: string[]) => {
	const made = await json<{ token: string }>(
		await call("/v1/me/tokens", {
			body: JSON.stringify({
				name: "Build agent",
				scopes,
				expiresInDays: 7,
			}),
		}),
	);
	return { authorization: `Bearer ${made.token}` };
};

const open = (folder: string, value: boolean) =>
	call(`/v1/media/folders/${folder}`, {
		method: "PATCH",
		body: JSON.stringify({ public: value }),
	});

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, [
		...coreMigrations,
		...authMigrations,
		...mediaMigrations,
	]);
	resetAuthConfig();
	r2 = new MockR2();
	useServices({
		env: {
			DB: d1,
			MEDIA: r2.binding,
			AUTH_SECRET: "a".repeat(32),
			LOCAL_SIGN_IN: "true",
		} as unknown as Env,
		db: drizzle(d1),
		waitUntil: () => {},
		poke: () => {},
	});
	const signedIn = await call("/auth/local", {
		body: JSON.stringify({ email: "jane@example.com", name: "Jane" }),
		anonymous: true,
	});
	cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
});

test("a token uploads a file and the answer has its addresses", async () => {
	const made = await json<{ url: string; versionUrl: string }>(
		await file("/media/web/a.txt", {
			body: "hello",
			headers: await token("media.write"),
		}),
	);
	expect(made).toMatchObject({
		url: "http://localhost/media/web/a.txt",
		type: "text/plain; charset=utf-8",
		label: "Build agent",
		via: "token",
	});
	const named = await file("/media/web/a.txt");
	expect(await named.text()).toBe("hello");
	expect(named.headers.get("cache-control")).toBe("private, no-cache");
	const fixed = await file(made.versionUrl.slice(origin.length));
	expect(fixed.headers.get("cache-control")).toBe(
		"private, max-age=31536000, immutable",
	);
	await json(await file("/media/web/a.txt", { body: "replaced" }));
	expect(await (await file("/media/web/a.txt")).text()).toBe("replaced");
	expect(
		await (await file(made.versionUrl.slice(origin.length))).text(),
	).toBe("hello");
});

test("private files need permission, and don't show whether they exist", async () => {
	await file("/media/web/a.txt", { body: "hello" });
	const there = await file("/media/web/a.txt", { anonymous: true });
	const missing = await file("/media/web/b.txt", { anonymous: true });
	expect([there.status, missing.status]).toEqual([401, 401]);
	expect(await there.text()).toBe(await missing.text());
	const writer = await token("media.write");
	expect((await file("/media/web/a.txt", { headers: writer })).status).toBe(
		403,
	);
	const reader = await token("media.read");
	expect((await file("/media/web/a.txt", { headers: reader })).status).toBe(
		200,
	);
	expect(
		(await file("/media/web/a.txt", { body: "x", headers: reader })).status,
	).toBe(403);
	// A dead token isn't swapped for nothing.
	expect(
		(
			await file("/media/web/a.txt", {
				headers: { authorization: "Bearer bolt_pat_gone" },
			})
		).status,
	).toBe(401);
	expect((await file("/media/web/b.txt")).status).toBe(404);
	expect((await file("/media/web%2F..%2Fb")).status).toBe(404);
});

test("another site can't upload with someone's cookie", async () => {
	const response = await file("/media/web/a.txt", {
		body: "x",
		headers: {
			origin: "https://evil.example",
			"sec-fetch-site": "cross-site",
		},
	});
	expect(response.status).toBe(401);
	expect(r2.objects.size).toBe(0);
});

test("a public folder is open to anyone, only while it's public", async () => {
	await file("/media/brand/logo.svg", { body: "<svg/>" });
	await json(await open("brand", true));
	const response = await file("/media/brand/logo.svg", { anonymous: true });
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("public, no-cache");
	expect(response.headers.get("access-control-allow-origin")).toBe("*");
	// Opened by itself, an SVG can't run scripts as this site.
	expect(response.headers.get("content-security-policy")).toContain(
		"sandbox",
	);
	expect(
		(
			await file("/media/brand/x.svg", {
				body: "<svg/>",
				anonymous: true,
			})
		).status,
	).toBe(401);
	await json(await open("brand", false));
	expect(
		(await file("/media/brand/logo.svg", { anonymous: true })).status,
	).toBe(401);
	expect(
		(
			await call("/v1/media/folders/brand", {
				method: "PATCH",
				body: '{"public":true}',
				headers: await token("media.write"),
			})
		).status,
	).toBe(403);
});

test("ranges, revalidation and HEAD", async () => {
	await file("/media/web/a.txt", { body: "0123456789" });
	const get = (extra: Record<string, string>, method = "GET") =>
		file("/media/web/a.txt", { method, headers: extra });
	const part = await get({ range: "bytes=2-4" });
	expect(part.status).toBe(206);
	expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
	expect(await part.text()).toBe("234");
	const past = await get({ range: "bytes=10-" });
	expect(past.status).toBe(416);
	expect(past.headers.get("content-range")).toBe("bytes */10");
	const etag = part.headers.get("etag")!;
	r2.reads = 0;
	expect((await get({ "if-none-match": `"x", W/${etag}` })).status).toBe(304);
	const head = await get({}, "HEAD");
	expect(head.headers.get("content-length")).toBe("10");
	expect(r2.reads).toBe(0);
	// Seeking in a file that was since replaced starts over.
	expect(
		(await get({ range: "bytes=2-4", "if-range": '"old"' })).status,
	).toBe(200);
	expect((await get({ range: "bytes=2-4", "if-range": etag })).status).toBe(
		206,
	);
});

test("uploads in parts go through the operations", async () => {
	const auth = await token("media.write", "media.read");
	const started = await json<{ uploadId: string; partUrl: string }>(
		await call("/v1/media/uploads", {
			body: '{"path":"web/film.mp4","size":5}',
			headers: auth,
		}),
	);
	const part = await json(
		await file(started.partUrl + "1", { body: "12345", headers: auth }),
	);
	await json(
		await call(`/v1/media/uploads/${started.uploadId}/finish`, {
			body: JSON.stringify({ parts: [part] }),
			headers: auth,
		}),
	);
	const list = await json<{ files: unknown[] }>(
		await call("/v1/media/files?folder=web", { headers: auth }),
	);
	expect(list.files).toMatchObject([{ path: "web/film.mp4", versions: 1 }]);
	expect(
		await json(
			await call("/v1/media/files?path=web/film.mp4", {
				method: "DELETE",
				headers: auth,
			}),
		),
	).toEqual({ deleted: 1, freed: 5 });
	expect((await file("/media/web/film.mp4")).status).toBe(404);
});

test("a PUT says what's wrong with it", async () => {
	expect((await file("/media/a.txt", { body: "x" })).status).toBe(422);
	expect((await file("/media/web/a.txt", { method: "PUT" })).status).toBe(
		411,
	);
	expect((await file("/media/web/a.txt", { method: "POST" })).status).toBe(
		405,
	);
});
