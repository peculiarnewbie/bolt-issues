import { invalid, type CodeReader, type CodeStore } from "@bolt-issues/core";

/** What a commit serves and runs. Worked out from its files, never stored in D1. */
export type Snapshot = {
	/** File ids by their path in the public folder. */
	files: Record<string, string>;
	server: AppServer | null;
	/** Why it can't open, in words for whoever wrote it. */
	problems: string[];
};

export type AppServer = {
	/** Changes only when the server's own folder does. */
	id: string;
	entry: string;
	/** File ids by path in the repository. */
	modules: Record<string, string>;
};

export const MAX_FILES = 2000;
const MAX_MODULES = 200;
/** Git isn't for more, and a file is read whole on the way to R2. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_SERVER_BYTES = 4 * 1024 * 1024;
const READS_AT_ONCE = 8;
/** What a server can import. */
export const MODULE = /\.(?:js|mjs|json|txt|html|sql|wasm)$/;

type Manifest = { public: string; server: string; named: boolean };
type Entry = Awaited<ReturnType<CodeReader["tree"]>>[number];

const isPath = (value: string) =>
	value.length <= 200 &&
	value
		.split("/")
		.every((part) => /^[\w@.-]+$/.test(part) && !/^\.+$/.test(part));

function parseManifest(text: string | null, problems: string[]): Manifest {
	const manifest = {
		public: "public",
		server: "server/index.js",
		named: false,
	};
	if (text === null) return manifest;
	let input: unknown;
	try {
		input = JSON.parse(text);
	} catch {
		problems.push("app.json isn't valid JSON.");
		return manifest;
	}
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		problems.push('app.json should be an object, like {"public": "dist"}.');
		return manifest;
	}
	for (const [key, value] of Object.entries(input)) {
		if (key !== "public" && key !== "server") {
			problems.push(
				`app.json has "${key}". It takes only "public" and "server".`,
			);
			continue;
		}
		const path = typeof value === "string" ? value.replace(/\/$/, "") : "";
		if (!isPath(path))
			problems.push(
				`"${key}" in app.json should be a path in the repository, like ${key === "public" ? "dist" : "server/index.js"}.`,
			);
		else manifest[key] = path;
		if (key === "server") manifest.named = true;
	}
	return manifest;
}

/** The entry at `path`, or null. */
async function find(
	reader: CodeReader,
	root: readonly Entry[],
	path: string,
): Promise<Entry | null> {
	let entries = root;
	let entry: Entry | undefined;
	for (const [i, part] of path.split("/").entries()) {
		if (i) {
			if (entry!.kind !== "folder") return null;
			entries = await reader.tree(entry!.id);
		}
		entry = entries.find(({ name }) => name === part);
		if (!entry) return null;
	}
	return entry!;
}

/** Every file under a folder, or null when there are more than `max`. */
async function walk(
	reader: CodeReader,
	folder: string,
	max: number,
	keep: (path: string) => boolean = () => true,
): Promise<Record<string, string> | null> {
	const files: Record<string, string> = Object.create(null);
	let count = 0;
	let folders = [{ id: folder, path: "" }];
	while (folders.length) {
		const batch = folders.slice(0, READS_AT_ONCE);
		folders = folders.slice(READS_AT_ONCE);
		const read = await Promise.all(batch.map(({ id }) => reader.tree(id)));
		for (const [i, entries] of read.entries())
			for (const { name, id, kind } of entries) {
				const path = batch[i]!.path + name;
				if (kind === "folder") {
					folders.push({ id, path: path + "/" });
				} else if (keep(path)) {
					if (++count > max) return null;
					files[path] = id;
				}
			}
		// Folders of folders with nothing in them shouldn't go on forever.
		if (folders.length > max) return null;
	}
	return files;
}

/** Works out what a commit's files serve and run. */
export async function readSnapshot(
	reader: CodeReader,
	tree: string,
): Promise<Snapshot> {
	const problems: string[] = [];
	const root = await reader.tree(tree);
	const manifestFile = root.find(({ name }) => name === "app.json");
	const text = manifestFile
		? await (await reader.file(manifestFile.id))?.text()
		: null;
	const manifest = parseManifest(text ?? null, problems);
	const serverFolder = manifest.server.split("/").slice(0, -1).join("/");
	const inside = (path: string, folder: string) =>
		(path + "/").startsWith(folder + "/");

	if (!serverFolder)
		problems.push(
			`Put ${manifest.server} in a folder of its own, like server/index.js.`,
		);
	else if (
		inside(manifest.public, serverFolder) ||
		inside(serverFolder, manifest.public)
	)
		problems.push(
			`Keep the server (${serverFolder}/) and what browsers get (${manifest.public}/) in separate folders.`,
		);
	if (problems.length) return { files: {}, server: null, problems };

	const [publicFolder, serverRoot] = await Promise.all([
		find(reader, root, manifest.public),
		find(reader, root, serverFolder),
	]);
	const none: Record<string, string> = {};
	const [files, modules] = await Promise.all([
		publicFolder?.kind === "folder"
			? walk(reader, publicFolder.id, MAX_FILES)
			: none,
		serverRoot?.kind === "folder"
			? walk(reader, serverRoot.id, MAX_MODULES, (path) =>
					MODULE.test(path),
				)
			: none,
	]);
	if (!files)
		problems.push(
			`${manifest.public}/ has more than ${MAX_FILES} files. Keep media in Media, and leave out what browsers don't load.`,
		);
	if (!modules)
		problems.push(
			`${serverFolder}/ has more than ${MAX_MODULES} modules. Bundle the server into fewer files.`,
		);
	let server: AppServer | null = null;
	if (modules) {
		const paths = Object.fromEntries(
			Object.entries(modules).map(([path, id]) => [
				`${serverFolder}/${path}`,
				id,
			]),
		);
		if (paths[manifest.server])
			server = {
				id: serverRoot!.id,
				entry: manifest.server,
				modules: paths,
			};
		else if (manifest.named)
			problems.push(
				`app.json names ${manifest.server} as the server, but it isn't in this commit.`,
			);
	}
	if (files && !files["index.html"] && !server)
		problems.push(
			`Add ${manifest.public}/index.html, the page the app opens with.` +
				(manifest.public === "public"
					? ' If a build writes it somewhere else, commit that folder and name it in app.json: {"public": "dist"}.'
					: ""),
		);
	const index = files?.["index.html"];
	const html = index && (await (await reader.file(index))?.text());
	const absolute =
		html &&
		/<(?:script|link)\b[^>]*?\b(?:src|href)=["']?(\/(?!\/)[^"'\s>]*)/i.exec(
			html,
		)?.[1];
	if (absolute)
		problems.push(
			`${manifest.public}/index.html loads ${absolute}. An app doesn't live at the root of the site, so write .${absolute} instead. In Vite, set base: "./".`,
		);
	return { files: files ?? {}, server, problems };
}

/** The deployment's bucket, for what's read from repositories. */
export type SnapshotStore = { bucket: R2Bucket; code: CodeStore };

const recent = new Map<string, Snapshot>();
const RECENT = 50;

/**
 * A commit's snapshot by the id of its files, which never change. R2 keeps
 * it so that an isolate which hasn't seen it reads one object, not a folder
 * at a time.
 */
export async function snapshotOf(
	{ bucket, code }: SnapshotStore,
	repo: string,
	tree: string,
): Promise<Snapshot> {
	let found = recent.get(tree);
	if (found) return found;
	// The number goes up when readSnapshot changes what it finds.
	const key = `snapshots/1/${tree}.json`;
	const stored = await bucket.get(key);
	if (stored) found = await stored.json<Snapshot>();
	else {
		found = await code.read(repo, (reader) => readSnapshot(reader, tree));
		await bucket.put(key, JSON.stringify(found));
	}
	recent.set(tree, found);
	if (recent.size > RECENT) recent.delete(recent.keys().next().value!);
	return found;
}

/** A repository's file, copied to R2 the first time someone needs it. */
export async function openFile(
	{ bucket, code }: SnapshotStore,
	repo: string,
	id: string,
	rangeOf: (
		size: number,
	) => { offset: number; length: number } | "unsatisfiable" | null = () =>
		null,
): Promise<{
	size: number;
	range: ReturnType<typeof rangeOf>;
	body: ReadableStream | null;
} | null> {
	const key = `files/${id}`;
	const known = await bucket.head(key);
	if (known) {
		const { size } = known;
		const range = rangeOf(size);
		if (range === "unsatisfiable") return { size, range, body: null };
		const object = await bucket.get(key, range ? { range } : {});
		if (object) return { size, range, body: object.body };
	}
	const blob = await code.read(repo, (reader) => reader.file(id));
	if (!blob) return null;
	const { size } = blob;
	if (size > MAX_FILE_BYTES)
		throw invalid(
			`An app's files can be ${MAX_FILE_BYTES / 1024 / 1024} MiB each. Put larger ones in Media.`,
		);
	await bucket.put(key, await blob.arrayBuffer());
	const range = rangeOf(size);
	return {
		size,
		range,
		body:
			range === "unsatisfiable"
				? null
				: (range
						? blob.slice(range.offset, range.offset + range.length)
						: blob
					).stream(),
	};
}
