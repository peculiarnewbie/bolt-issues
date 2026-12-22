import { expect, test } from "bun:test";
import type { CodeReader } from "@bolt-issues/core";
import { readSnapshot } from "../src/snapshot";

/** A repository of `files`, whose ids are the paths themselves. */
function reader(files: Record<string, string>): CodeReader {
	return {
		commits: async () => [],
		async tree(folder) {
			const under = folder === "/" ? "" : folder + "/";
			const names = new Map<string, "file" | "folder">();
			for (const path of Object.keys(files)) {
				if (!path.startsWith(under)) continue;
				const [name, ...rest] = path.slice(under.length).split("/");
				names.set(name!, rest.length ? "folder" : "file");
			}
			return [...names].map(([name, kind]) => ({
				name,
				kind,
				id: under + name,
			}));
		},
		file: async (path) =>
			files[path] === undefined ? null : new Blob([files[path]]),
	};
}
const read = (files: Record<string, string>) =>
	readSnapshot(reader(files), "/");
const page = { "public/index.html": "<h1>Hi</h1>" };

test("a commit serves its public folder and runs its server folder", async () => {
	const found = await read({
		...page,
		"public/img/a.png": "a",
		"server/index.js": "s",
		"server/lib/b.js": "b",
		"server/notes.md": "not a module",
		"README.md": "never served",
	});
	expect(found.problems).toEqual([]);
	expect(Object.keys(found.files).sort()).toEqual([
		"img/a.png",
		"index.html",
	]);
	expect(found.server).toEqual({
		id: "server",
		entry: "server/index.js",
		modules: {
			"server/index.js": "server/index.js",
			"server/lib/b.js": "server/lib/b.js",
		},
	});
});

test("app.json names other folders", async () => {
	const found = await read({
		"app.json": '{"public": "web/dist/", "server": "api/main.mjs"}',
		"web/dist/index.html": "<h1>Hi</h1>",
		"api/main.mjs": "s",
		"public/old.html": "",
	});
	expect(found.problems).toEqual([]);
	expect(Object.keys(found.files)).toEqual(["index.html"]);
	expect(found.server?.entry).toBe("api/main.mjs");
});

test("either half is enough", async () => {
	expect((await read(page)).server).toBeNull();
	expect((await read({ "server/index.js": "s" })).problems).toEqual([]);
});

test("a commit that can't open says what to change", async () => {
	const cases: [Record<string, string>, RegExp][] = [
		[{ "index.html": "" }, /Add public\/index\.html/],
		[{ ...page, "app.json": "{" }, /isn't valid JSON/],
		[{ ...page, "app.json": "[]" }, /should be an object/],
		[{ ...page, "app.json": '{"spa": true}' }, /"spa"/],
		[{ ...page, "app.json": '{"public": "../x"}' }, /should be a path/],
		[{ ...page, "app.json": '{"public": "."}' }, /should be a path/],
		[{ ...page, "app.json": '{"public": 4}' }, /should be a path/],
		[
			{ ...page, "app.json": '{"server": "index.js"}' },
			/folder of its own/,
		],
		[
			{ ...page, "app.json": '{"server": "public/api/index.js"}' },
			/separate folders/,
		],
		[
			{ ...page, "app.json": '{"server": "api/main.js"}' },
			/isn't in this commit/,
		],
		[
			{
				"public/index.html":
					'<script type="module" src="/assets/a.js">',
			},
			/write \.\/assets\/a\.js/,
		],
		[
			Object.fromEntries(
				Array.from({ length: 2001 }, (_, i) => [`public/${i}.txt`, ""]),
			),
			/more than 2000 files/,
		],
	];
	for (const [files, problem] of cases)
		expect((await read(files)).problems.join("\n")).toMatch(problem);
});

test("addresses to other sites and links aren't mistaken for the root", async () => {
	const found = await read({
		"public/index.html":
			'<script src="//cdn.example.com/a.js"></script><script src="https://esm.sh/x"></script><a href="/">Home</a><link rel="icon" href="./a.svg">',
	});
	expect(found.problems).toEqual([]);
});
