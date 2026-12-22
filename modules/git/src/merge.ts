import type { ArtifactTreeEntry } from "./artifacts";
import type { GitCommit, GitRead } from "./changes";
import { reportAccepted } from "./git-proxy";

/**
 * Merges in the Worker, with no checkout: finds the common ancestor, merges
 * folder by folder, and pushes the result as a pack. Files are never merged
 * line by line: one that both sides changed is a conflict to solve in Git.
 */

type Bytes = Uint8Array<ArrayBuffer>;
const encoder = new TextEncoder();
const join = (parts: readonly Uint8Array[]): Bytes => {
	const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
const sha1 = async (bytes: Bytes) =>
	new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
const hex = (bytes: Uint8Array) =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const unhex = (id: string) =>
	Uint8Array.from(id.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

export type GitObject = { type: "commit" | "tree"; bytes: Bytes };

/** The id Git gives an object. */
export const objectId = async ({ type, bytes }: GitObject) =>
	hex(await sha1(join([encoder.encode(`${type} ${bytes.length}\0`), bytes])));

// --- History ---

/** Pages of history one merge may read before it gives up. */
const MAX_PAGES = 50;
const PAGE = 100;

const dateOf = (commit: GitCommit) => commit.committedAt ?? commit.authoredAt;

/** Why something can't be merged here, in words for the person merging. */
export class CannotMerge extends Error {}

/**
 * Walks back from two commits, newest first, until their histories meet, as
 * `git merge-base --all` does. `ahead` holds the commits only `one` has.
 */
export async function compareHistory(
	repo: Pick<GitRead, "log">,
	one: string,
	two: string,
): Promise<{ bases: string[]; ahead: Map<string, GitCommit> }> {
	const known = new Map<string, GitCommit>();
	let pages = 0;
	const read = async (hash: string) => {
		if (!known.has(hash)) {
			if (++pages > MAX_PAGES)
				throw new CannotMerge(
					"The two histories are too far apart to merge here. Merge them with Git instead.",
				);
			for (const commit of await repo.log({ ref: hash, limit: PAGE }))
				known.set(commit.hash, commit);
		}
		const commit = known.get(hash);
		if (!commit?.parents)
			throw new CannotMerge(
				`Commit ${hash} couldn't be read. Try again.`,
			);
		return commit;
	};

	const ONE = 1;
	const TWO = 2;
	const STALE = 4;
	const marks = new Map<string, number>();
	const queue = new Set<string>();
	const bases = new Set<string>();
	const mark = async (hash: string, bits: number) => {
		const before = marks.get(hash) ?? 0;
		if ((before & bits) === bits) return;
		await read(hash);
		marks.set(hash, before | bits);
		queue.add(hash);
	};
	await mark(one, ONE);
	await mark(two, TWO);
	const live = (hashes: Iterable<string>) =>
		[...hashes].filter((hash) => !(marks.get(hash)! & STALE));
	// Commit dates can be out of order, so a second base may still turn out to
	// be an ancestor of the first. Then the walk goes on to the end.
	while (live(queue).length || (queue.size && live(bases).length > 1)) {
		let next = "";
		for (const hash of queue)
			if (!next || dateOf(known.get(hash)!) > dateOf(known.get(next)!))
				next = hash;
		queue.delete(next);
		let bits = marks.get(next)!;
		if ((bits & (ONE | TWO)) === (ONE | TWO) && !(bits & STALE)) {
			bases.add(next);
			bits |= STALE;
		}
		for (const parent of known.get(next)!.parents!)
			await mark(parent, bits);
	}
	return {
		bases: live(bases),
		ahead: new Map(
			[...marks]
				.filter(([, bits]) => bits === ONE)
				.map(([hash]) => [hash, known.get(hash)!]),
		),
	};
}

// --- Trees ---

const isTree = (entry: ArtifactTreeEntry | undefined) => entry?.type === "tree";
const modeOf = (entry: ArtifactTreeEntry) => entry.mode.replace(/^0+/, "");
const same = (
	a: ArtifactTreeEntry | undefined,
	b: ArtifactTreeEntry | undefined,
) => a?.hash === b?.hash && (!a || !b || modeOf(a) === modeOf(b));

function writeTree(entries: readonly ArtifactTreeEntry[]): GitObject {
	// Git sorts by bytes, and a folder as if its name ended in a slash.
	const sorted = entries
		.map((entry) => ({
			entry,
			key: encoder.encode(entry.name + (isTree(entry) ? "/" : "")),
		}))
		.sort((a, b) => {
			const length = Math.min(a.key.length, b.key.length);
			for (let i = 0; i < length; i++)
				if (a.key[i] !== b.key[i]) return a.key[i]! - b.key[i]!;
			return a.key.length - b.key.length;
		});
	return {
		type: "tree",
		bytes: join(
			sorted.flatMap(({ entry }) => [
				encoder.encode(`${modeOf(entry)} ${entry.name}\0`),
				unhex(entry.hash),
			]),
		),
	};
}

export type TreeMerge = {
	tree: string;
	/** The folders the merge made, by id. */
	objects: Map<string, GitObject>;
	/** Paths both sides changed. The tree means nothing unless it's empty. */
	conflicts: string[];
};

/** Merges two folders that grew out of `base`. */
export async function mergeTrees(
	repo: Pick<GitRead, "readTree">,
	base: string,
	ours: string,
	theirs: string,
): Promise<TreeMerge> {
	const objects = new Map<string, GitObject>();
	const conflicts: string[] = [];
	const read = async (hash: string) => {
		const entries = await repo.readTree(hash);
		if (!entries)
			throw new CannotMerge(
				`Folder ${hash} couldn't be read. Try again.`,
			);
		return entries;
	};
	const walk = async (
		path: string,
		base: string | null,
		ours: string,
		theirs: string,
	): Promise<string | null> => {
		const [before, mine, other] = await Promise.all([
			base === null ? [] : read(base),
			read(ours),
			read(theirs),
		]);
		// Names and modes come back as text. If they don't make the same
		// folder again, writing one from them would change files silently.
		if ((await objectId(writeTree(mine))) !== ours)
			throw new CannotMerge(
				`The folder ${path || "/"} can't be merged here. Merge it with Git instead.`,
			);
		const find = (entries: readonly ArtifactTreeEntry[], name: string) =>
			entries.find((entry) => entry.name === name);
		const names = new Set([...mine, ...other].map(({ name }) => name));
		const merged: ArtifactTreeEntry[] = [];
		for (const name of names) {
			const was = find(before, name);
			const a = find(mine, name);
			const b = find(other, name);
			if (same(a, b) || same(was, b)) {
				if (a) merged.push(a);
			} else if (same(was, a)) {
				if (b) merged.push(b);
			} else if (a && b && isTree(a) && isTree(b)) {
				const hash = await walk(
					`${path}${name}/`,
					was && isTree(was) ? was.hash : null,
					a.hash,
					b.hash,
				);
				if (hash) merged.push({ ...a, hash });
			} else conflicts.push(path + name);
		}
		// Git has no empty folders below the top one.
		if (path && !merged.length) return null;
		const tree = writeTree(merged);
		const id = await objectId(tree);
		if (id !== ours) objects.set(id, tree);
		return id;
	};
	const tree = await walk("", base, ours, theirs);
	return { tree: tree!, objects, conflicts };
}

// --- Commits and packs ---

const oneLine = (text: string) => text.replace(/[\0-\x1f<>]+/g, " ").trim();

export function writeCommit(input: {
	tree: string;
	parents: readonly string[];
	author: { name: string; email: string };
	at: Date;
	message: string;
}): GitObject {
	const { author } = input;
	const who = `${oneLine(author.name) || "Unknown"} <${oneLine(author.email)}> ${Math.floor(input.at.getTime() / 1000)} +0000`;
	return {
		type: "commit",
		bytes: encoder.encode(
			[
				`tree ${input.tree}`,
				...input.parents.map((parent) => `parent ${parent}`),
				`author ${who}`,
				`committer ${who}`,
				"",
				input.message
					.replaceAll("\0", "")
					.replace(/\r\n?/g, "\n")
					.trim() + "\n",
			].join("\n"),
		),
	};
}

const deflate = async (bytes: Bytes) =>
	new Uint8Array(
		await new Response(
			new Blob([bytes])
				.stream()
				.pipeThrough(new CompressionStream("deflate")),
		).arrayBuffer(),
	);

/** Objects as Git sends them. */
export async function writePack(objects: readonly GitObject[]) {
	const head = new Uint8Array(12);
	head.set(encoder.encode("PACK"));
	const view = new DataView(head.buffer);
	view.setUint32(4, 2);
	view.setUint32(8, objects.length);
	const parts = [head];
	for (const { type, bytes } of objects) {
		let size = bytes.length;
		const header = [((type === "commit" ? 1 : 2) << 4) | (size & 15)];
		size = Math.floor(size / 16);
		while (size > 0) {
			header[header.length - 1]! |= 0x80;
			header.push(size & 0x7f);
			size = Math.floor(size / 128);
		}
		parts.push(Uint8Array.from(header), await deflate(bytes));
	}
	const pack = join(parts);
	return join([pack, await sha1(pack)]);
}

/**
 * Moves one ref from `old` to `new`, sending the objects it needs. Git
 * refuses it when the ref isn't at `old` any more, and this returns false.
 */
export async function pushRef(input: {
	remote: string;
	token: string;
	ref: string;
	old: string;
	new: string;
	objects: readonly GitObject[];
	fetch: (request: Request) => Promise<Response>;
}): Promise<boolean> {
	const command = `${input.old} ${input.new} ${input.ref}\0report-status`;
	const size = (command.length + 4).toString(16).padStart(4, "0");
	const response = await input.fetch(
		new Request(`${input.remote.replace(/\/$/, "")}/git-receive-pack`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${input.token}`,
				"content-type": "application/x-git-receive-pack-request",
				accept: "application/x-git-receive-pack-result",
			},
			body: join([
				encoder.encode(`${size}${command}0000`),
				await writePack(input.objects),
			]),
		}),
	);
	const body = new Uint8Array(await response.arrayBuffer());
	return response.ok && reportAccepted(body, input.ref, false);
}
