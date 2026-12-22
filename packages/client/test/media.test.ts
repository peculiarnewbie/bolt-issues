import { expect, test } from "bun:test";
import {
	createMediaStore,
	formatBytes,
	type MediaUpload,
	type SendBytes,
} from "../src/media";

const MiB = 1024 * 1024;
type Call = { method: string; path: string; body: unknown };

/** A server that takes uploads and lists nothing. */
function setup(send: SendBytes) {
	const calls: Call[] = [];
	const fetchImpl = (async (input: URL, init: RequestInit) => {
		const path = input.pathname.replace("/api/v1/media", "");
		const body = init.body ? JSON.parse(String(init.body)) : undefined;
		calls.push({ method: init.method!, path, body });
		return Response.json(
			path === "/uploads"
				? {
						uploadId: "u1",
						partSize: 32 * MiB,
						parts: Math.ceil(body.size / (32 * MiB)),
						partUrl: "/media/web/film.mp4?upload=u1&part=",
					}
				: { folders: [], files: [], nextAfter: null },
		);
	}) as unknown as typeof fetch;
	const store = createMediaStore({ fetchImpl, send });
	const seen: MediaUpload[] = [];
	store.subscribe(() => seen.push(...store.getSnapshot().uploads));
	return { store, calls, seen };
}
const ok = (data: unknown) => ({ data, error: null, status: 200 });

test("a small file is one request to an escaped address", async () => {
	const urls: string[] = [];
	const { store, seen } = setup(async (url, body, { progress }) => {
		urls.push(url);
		progress(body.size);
		return ok({});
	});
	await store.upload("/web/img/", [new File(["hello"], "a #1.png")]);
	expect(urls).toEqual(["/media/web/img/a%20%231.png"]);
	expect(seen.at(-1)).toMatchObject({ sent: 5, size: 5, error: null });
	expect(store.getSnapshot().uploads).toEqual([]);
});

test("a large file goes in parts, trying a dropped one again", async () => {
	let dropped = false;
	const sizes = new Map<string, number>();
	const { store, calls } = setup(async (url, body) => {
		const part = new URL(url, "http://x").searchParams.get("part")!;
		if (part === "2" && !dropped) {
			dropped = true;
			throw new Error("The connection dropped.");
		}
		sizes.set(part, body.size);
		return ok({ partNumber: Number(part), etag: part });
	});
	await store.upload("web", [
		new File([new Uint8Array(70 * MiB)], "film.mp4"),
	]);
	expect(Object.fromEntries(sizes)).toEqual({
		1: 32 * MiB,
		2: 32 * MiB,
		3: 6 * MiB,
	});
	const finish = calls.find((call) => call.path === "/uploads/u1/finish")!;
	expect((finish.body as { parts: unknown[] }).parts).toHaveLength(3);
	expect(store.getSnapshot().uploads).toEqual([]);
});

test("a refused upload says why until it's dismissed", async () => {
	const { store } = setup(async () => ({
		data: null,
		error: { value: { detail: "Start the path with a folder." } },
		status: 422,
	}));
	await store.upload("Web", [new File(["x"], "a.png")]);
	const [failed] = store.getSnapshot().uploads;
	expect(failed!.error).toBe("Start the path with a folder.");
	store.dismiss(failed!.id);
	expect(store.getSnapshot().uploads).toEqual([]);
});

test("canceling a large upload drops its parts on the server", async () => {
	const { store, calls } = setup(
		(_, __, { signal }) =>
			new Promise((_, reject) =>
				signal.addEventListener("abort", () =>
					reject(new Error("Canceled.")),
				),
			),
	);
	const done = store.upload("web", [
		new File([new Uint8Array(33 * MiB)], "film.mp4"),
	]);
	while (!calls.length) await Bun.sleep(1);
	await Bun.sleep(1);
	store.dismiss(store.getSnapshot().uploads[0]!.id);
	await done;
	expect(store.getSnapshot().uploads).toEqual([]);
	expect(calls.map(({ method, path }) => `${method} ${path}`)).toContain(
		"DELETE /uploads/u1",
	);
});

test("sizes read like a file manager's", () => {
	expect(
		[0, 999, 1000, 1536, 20 * MiB, 3.5 * 1024 * MiB].map(formatBytes),
	).toEqual(["0 B", "999 B", "1.0 KB", "1.5 KB", "20 MB", "3.5 GB"]);
});
