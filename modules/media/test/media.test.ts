import { beforeEach, expect, test } from "bun:test";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { migrate, sharedMigrations } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import {
	mediaMigrations,
	mediaPath,
	mediaUploads,
	MediaService,
	PART_BYTES,
	parseRange,
	pathOf,
	typeOf,
} from "../src/index";
import { MockR2 } from "./mock-r2";

const origin = "https://acme.example.com";
const jane = { userId: "jane", via: "web" };
let db: DrizzleD1Database;
let r2: MockR2;
let media: MediaService;
let now: Date;

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, [...sharedMigrations, ...mediaMigrations]);
	db = drizzle(d1);
	r2 = new MockR2();
	now = new Date("2026-01-01T00:00:00Z");
	media = new MediaService({ db, bucket: r2.binding, now: () => now });
});

const put = (path: string, text: string) =>
	media.put(origin, jane, path, new Response(text).body, text.length);

test("paths are a lowercase folder and a plain file name", () => {
	expect(mediaPath("web/img/Hero 2.png")).toEqual({
		path: "web/img/Hero 2.png",
		folder: "web",
	});
	for (const bad of [
		"hero.png",
		"/web/hero.png",
		"web/",
		"web//hero.png",
		"web/../secret",
		"web/./a",
		"Web/hero.png",
		"web/a\\b",
		"web/a\nb",
		"web/" + "a".repeat(600),
	])
		expect(() => mediaPath(bad), bad).toThrow();
	expect(pathOf("/api/v1/me")).toBeNull();
	expect(pathOf("/media/web/Hero%202.png")).toBe("web/Hero 2.png");
	// An encoded slash or a broken escape names no file.
	expect(pathOf("/media/web/%E0%A4%A")).toBe("");
	expect(typeOf("web/HERO.PNG")).toBe("image/png");
	expect(typeOf("web/thing")).toBe("application/octet-stream");
});

test("a path serves its latest upload, and every upload keeps an address", async () => {
	const first = await put("web/a.txt", "one");
	const second = await put("web/a.txt", "second");
	expect(second.url).toBe(first.url);
	expect(second.versionUrl).not.toBe(first.versionUrl);
	expect(await media.find("web/a.txt")).toMatchObject({
		id: second.version,
		public: false,
	});
	expect(await media.find("web/a.txt", first.version)).toMatchObject({
		size: 3,
	});
	// A version belongs to its path alone.
	expect(await media.find("web/b.txt", first.version)).toBeNull();
	expect(await media.listFolders()).toEqual([
		{ name: "web", public: false, files: 1, bytes: 9 },
	]);
	const { files } = await media.listFiles(origin, { folder: "web" });
	expect(files).toMatchObject([
		{ path: "web/a.txt", versions: 2, bytes: 9, size: 6 },
	]);
});

test("files are listed a page at a time", async () => {
	for (let i = 100; i < 205; i++) await put(`web/${i}.txt`, "x");
	await put("other/a.txt", "x");
	const first = await media.listFiles(origin, { folder: "web" });
	expect(first.files).toHaveLength(100);
	const rest = await media.listFiles(origin, {
		folder: "web",
		after: first.nextAfter!,
	});
	expect(rest.files.map((file) => file.path)).toEqual(
		[200, 201, 202, 203, 204].map((i) => `web/${i}.txt`),
	);
	expect(rest.nextAfter).toBeNull();
});

test("a body cut short leaves nothing behind", async () => {
	await expect(
		media.put(origin, jane, "web/a.txt", new Response("one").body, 9),
	).rejects.toMatchObject({ status: 422 });
	expect(r2.objects.size).toBe(0);
	expect(await media.listFolders()).toEqual([]);
});

test("deleting old uploads keeps the one served, deleting the file takes all", async () => {
	const first = await put("web/a.txt", "one");
	const second = await put("web/a.txt", "second");
	expect(await media.deleteOldVersions("web/a.txt")).toEqual({
		deleted: 1,
		freed: 3,
	});
	expect(await media.find("web/a.txt", first.version)).toBeNull();
	expect((await media.find("web/a.txt"))?.id).toBe(second.version);
	expect(r2.objects.size).toBe(1);
	expect(await media.deleteOldVersions("web/a.txt")).toEqual({
		deleted: 0,
		freed: 0,
	});
	await media.deleteFile("web/a.txt");
	expect(r2.objects.size).toBe(0);
	expect(await media.find("web/a.txt")).toBeNull();
	await expect(media.deleteFile("web/a.txt")).rejects.toMatchObject({
		status: 404,
	});
});

test("an upload that lands during a delete survives it", async () => {
	await put("web/a.txt", "one");
	const remove = r2.delete.bind(r2);
	let late = "";
	r2.delete = async (keys) => {
		await remove(keys);
		if (!late) late = (await put("web/a.txt", "late")).version;
	};
	await media.deleteFile("web/a.txt");
	expect((await media.find("web/a.txt"))?.id).toBe(late);
	expect(r2.objects.size).toBe(1);
});

test("large files arrive in parts, in any order", async () => {
	const size = PART_BYTES + 5;
	const upload = await media.startUpload("jane", {
		path: "web/film.mp4",
		size,
	});
	expect(upload).toMatchObject({ parts: 2, partSize: PART_BYTES });
	const part = (number: number, bytes: number, user = "jane") =>
		media.putPart(
			user,
			{ path: "web/film.mp4", uploadId: upload.uploadId, part: number },
			new Response(new Uint8Array(bytes)).body,
			bytes,
		);
	await expect(part(1, 5)).rejects.toMatchObject({ status: 422 });
	await expect(part(3, 5)).rejects.toMatchObject({ status: 422 });
	await expect(part(2, 5, "eli")).rejects.toMatchObject({ status: 404 });
	const parts = [await part(2, 5), await part(1, PART_BYTES)];
	expect(await media.find("web/film.mp4")).toBeNull();
	expect(
		await media.finishUpload(origin, jane, upload.uploadId, parts),
	).toMatchObject({ size });
});

test("an upload with a part missing doesn't become a file", async () => {
	const { uploadId } = await media.startUpload("jane", {
		path: "web/film.mp4",
		size: PART_BYTES + 5,
	});
	const last = await media.putPart(
		"jane",
		{ path: "web/film.mp4", uploadId, part: 2 },
		new Response("12345").body,
		5,
	);
	await expect(
		media.finishUpload(origin, jane, uploadId, [last]),
	).rejects.toMatchObject({ status: 409 });
	expect(await media.find("web/film.mp4")).toBeNull();
	expect(r2.objects.size).toBe(0);
});

test("finishing makes the file the latest, and works again after a lost write", async () => {
	const upload = await media.startUpload("jane", {
		path: "web/film.mp4",
		size: 5,
	});
	const part = await media.putPart(
		"jane",
		{ path: "web/film.mp4", uploadId: upload.uploadId, part: 1 },
		new Response("12345").body,
		5,
	);
	// R2 finished, but D1 never heard.
	const [row] = await db.select().from(mediaUploads);
	await r2
		.resumeMultipartUpload(`files/${upload.uploadId}`, row!.r2UploadId)
		.complete([part]);
	const file = await media.finishUpload(origin, jane, upload.uploadId, [
		part,
	]);
	expect(file).toMatchObject({ size: 5, type: "video/mp4" });
	expect(await db.select().from(mediaUploads)).toEqual([]);
	await expect(
		media.finishUpload(origin, jane, upload.uploadId, [part]),
	).rejects.toMatchObject({ status: 404 });
});

test("canceled and forgotten uploads go away", async () => {
	const start = () =>
		media.startUpload("jane", { path: "web/film.mp4", size: 5 });
	const first = await start();
	await media.cancelUpload("jane", first.uploadId);
	expect(r2.uploads.size).toBe(0);
	await start();
	now = new Date("2026-01-09T00:00:00Z");
	const last = await start();
	expect(await db.select().from(mediaUploads)).toMatchObject([
		{ id: last.uploadId },
	]);
});

test("byte ranges", () => {
	expect(parseRange(null, 10)).toBeNull();
	expect(parseRange("bytes=0-3", 10)).toEqual({ offset: 0, length: 4 });
	expect(parseRange("bytes=4-", 10)).toEqual({ offset: 4, length: 6 });
	expect(parseRange("bytes=-3", 10)).toEqual({ offset: 7, length: 3 });
	expect(parseRange("bytes=-30", 10)).toEqual({ offset: 0, length: 10 });
	expect(parseRange("bytes=8-99", 10)).toEqual({ offset: 8, length: 2 });
	expect(parseRange("bytes=10-", 10)).toBe("unsatisfiable");
	expect(parseRange("bytes=-0", 10)).toBe("unsatisfiable");
	expect(parseRange("bytes=0-", 0)).toBe("unsatisfiable");
	for (const whole of ["bytes=5-2", "bytes=-", "bytes=0-1,3-4", "items=0-1"])
		expect(parseRange(whole, 10), whole).toBeNull();
});
