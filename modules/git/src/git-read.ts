import type { ArtifactTreeEntry } from "./artifacts";
import {
	blobAt,
	blobText,
	diffTrees,
	treeAt,
	type GitCommit,
	type GitRead,
} from "./changes";
import type {
	CommitSummary,
	LastChanges,
	PathChange,
	PathHistory,
} from "./schemas";

/** Unix seconds (documented); local fixtures may return milliseconds. */
const isoTime = (value: number) =>
	new Date(value < 1e12 ? value * 1000 : value).toISOString();

export const commitView = (commit: GitCommit): CommitSummary => ({
	hash: commit.hash,
	message: commit.message.trimEnd(),
	authorName: commit.author.name,
	authorEmail: commit.author.email,
	authoredAt: isoTime(commit.authoredAt),
});

async function commitAt(repo: GitRead, at: string | null, branch = "main") {
	const [commit] = await repo.log({ ref: at ?? branch, limit: 1 });
	return commit && (at === null || commit.hash === at) ? commit : null;
}

/** One folder at a commit or branch; "" is the root folder. */
export async function readFolder(
	repo: GitRead,
	at: string | null,
	path: string,
	defaultBranch = "main",
): Promise<{
	commit: string;
	path: string;
	items: {
		name: string;
		path: string;
		kind: "directory" | "file";
		oid: string;
	}[];
} | null> {
	const commit = await commitAt(repo, at, defaultBranch);
	if (!commit) return null;
	const tree = await treeAt(repo, commit.treeHash, path);
	if (!tree) return null;
	const entries = (await repo.readTree(tree)) ?? [];
	const items = entries
		.filter((entry) => entry.type !== "gitlink")
		.map((entry) => ({
			name: entry.name,
			path: path ? `${path}/${entry.name}` : entry.name,
			kind:
				entry.type === "tree"
					? ("directory" as const)
					: ("file" as const),
			oid: entry.hash,
		}))
		.sort((a, b) =>
			a.kind === b.kind
				? a.name.localeCompare(b.name)
				: a.kind === "directory"
					? -1
					: 1,
		);
	return { commit: commit.hash, path, items };
}

/** First-parent history from a commit/ref, newest first. */
export async function readHistory(
	repo: GitRead,
	from: string | null,
	limit: number,
	defaultBranch = "main",
): Promise<{ items: CommitSummary[]; next: string | null } | null> {
	const commits = await repo.log({
		ref: from ?? defaultBranch,
		limit: limit + 1,
	});
	if (from !== null && commits.length === 0) return null;
	return {
		items: commits.slice(0, limit).map(commitView),
		next: commits[limit]?.hash ?? null,
	};
}

/** One commit and the files it changed against its first parent. */
export async function readCommit(repo: GitRead, commit: string) {
	const [self, parent] = await repo.log({ ref: commit, limit: 2 });
	if (!self || self.hash !== commit) return null;
	const diff = await diffTrees(repo, parent?.treeHash ?? null, self.treeHash);
	return {
		commit: commitView(self),
		parent: parent?.hash ?? null,
		files: diff.files,
		truncated: diff.truncated,
	};
}

/** One file at a commit/ref, as UTF-8 text when it is text. */
export async function readFile(
	repo: GitRead,
	at: string | null,
	path: string,
	defaultBranch = "main",
) {
	const commit = await commitAt(repo, at, defaultBranch);
	if (!commit) return null;
	const oid = await blobAt(repo, commit.treeHash, path);
	if (!oid) return null;
	const blob = await blobText(repo, oid);
	return {
		commit: commit.hash,
		path,
		oid,
		size: blob.size,
		text: blob.text,
		binary: blob.binary,
		tooLarge: blob.tooLarge,
	};
}

export const WALK_COMMITS = 200;
const walkCursor = (hash: string) => `w:${hash}`;
const walkStart = (cursor: string | null) =>
	cursor?.startsWith("w:") ? cursor.slice(2) : null;

function treeReader(repo: GitRead) {
	const cache = new Map<string, Promise<ArtifactTreeEntry[]>>();
	const entries = (hash: string) => {
		let found = cache.get(hash);
		if (!found) {
			found = repo.readTree(hash).then((value) => value ?? []);
			cache.set(hash, found);
		}
		return found;
	};
	const objectAt = async (
		tree: string,
		path: string,
	): Promise<{ hash: string; folder: boolean } | null> => {
		let current = { hash: tree, folder: true };
		for (const part of path ? path.split("/") : []) {
			if (!current.folder) return null;
			const entry = (await entries(current.hash)).find(
				(item) => item.name === part,
			);
			if (!entry || entry.type === "gitlink") return null;
			current = { hash: entry.hash, folder: entry.type === "tree" };
		}
		return current;
	};
	return { entries, objectAt };
}

async function walkCommits(
	repo: GitRead,
	from: string | null,
	defaultBranch = "main",
) {
	const commits = await repo.log({
		ref: from ?? defaultBranch,
		limit: WALK_COMMITS + 1,
	});
	if (from !== null && commits[0]?.hash !== from) return null;
	return commits;
}

/** Walks first-parent history for commits changing a file or folder. */
export async function walkPathHistory(
	repo: GitRead,
	at: string | null,
	path: string,
	kind: "file" | "folder",
	cursor: string | null,
	limit: number,
	defaultBranch = "main",
): Promise<PathHistory | null> {
	const commits = await walkCommits(
		repo,
		walkStart(cursor) ?? at,
		defaultBranch,
	);
	if (!commits) return null;
	const trees = treeReader(repo);
	const items: PathChange[] = [];
	const walked = Math.min(commits.length, WALK_COMMITS);
	for (let index = 0; index < walked; index++) {
		const commit = commits[index]!;
		const parent = commits[index + 1] ?? null;
		const [now, before] = await Promise.all([
			trees.objectAt(commit.treeHash, path),
			parent ? trees.objectAt(parent.treeHash, path) : null,
		]);
		const asKind = (object: typeof now) =>
			object && object.folder === (kind === "folder") ? object : null;
		const after = asKind(now);
		const prior = asKind(before);
		if (after?.hash === prior?.hash) continue;
		items.push({
			commit: commitView(commit),
			parent: parent?.hash ?? null,
			stats: null,
			status:
				kind === "folder"
					? null
					: !prior
						? "added"
						: !after
							? "deleted"
							: "modified",
			oldOid: kind === "file" ? (prior?.hash ?? null) : null,
			newOid: kind === "file" ? (after?.hash ?? null) : null,
		});
		if (items.length === limit) {
			return {
				state: "ready",
				items,
				next: parent ? walkCursor(parent.hash) : null,
			};
		}
	}
	const more = commits[WALK_COMMITS];
	return {
		state: more ? "partial" : "ready",
		items,
		next: more ? walkCursor(more.hash) : null,
	};
}

/** Walks first-parent history to find the newest commit under each folder entry. */
export async function walkLastChanges(
	repo: GitRead,
	at: string | null,
	path: string,
	defaultBranch = "main",
): Promise<LastChanges | null> {
	const commits = await walkCommits(repo, at, defaultBranch);
	if (!commits || commits.length === 0) return null;
	const trees = treeReader(repo);
	const folderAt = async (tree: string) => {
		const folder = await trees.objectAt(tree, path);
		return folder?.folder ? folder.hash : null;
	};
	const top = await folderAt(commits[0]!.treeHash);
	if (!top) return null;
	const pending = new Set((await trees.entries(top)).map((e) => e.name));
	const changes: LastChanges["changes"] = [];
	const walked = Math.min(commits.length, WALK_COMMITS);
	for (let index = 0; index < walked && pending.size > 0; index++) {
		const commit = commits[index]!;
		const parent = commits[index + 1] ?? null;
		const [now, before] = await Promise.all([
			folderAt(commit.treeHash),
			parent ? folderAt(parent.treeHash) : null,
		]);
		if (now === before) continue;
		const [after, prior] = await Promise.all([
			now ? trees.entries(now) : [],
			before ? trees.entries(before) : [],
		]);
		for (const name of [...pending]) {
			const left = prior.find((entry) => entry.name === name);
			const right = after.find((entry) => entry.name === name);
			if (left?.hash === right?.hash && left?.type === right?.type)
				continue;
			pending.delete(name);
			changes.push({ name, commit: commitView(commit) });
		}
	}
	return {
		state: pending.size > 0 ? "partial" : "ready",
		changes,
	};
}
