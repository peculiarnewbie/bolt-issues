import type { ArtifactCommitWire, ArtifactTreeEntry } from "./artifacts";
import type { ChangedFile } from "./schemas";

export type GitCommit = Omit<
	ArtifactCommitWire,
	"parents" | "committer" | "committedAt"
> & {
	parents?: readonly string[];
	committedAt?: number;
};

export interface GitRead {
	log(opts?: {
		ref?: string;
		limit?: number;
		offset?: number;
	}): Promise<GitCommit[]>;
	readTree(hash: string): Promise<ArtifactTreeEntry[] | null>;
	readBlob(hash: string): Promise<Blob | null>;
}

/** Most changed files listed for one PR or commit diff; extras set truncated. */
export const MAX_FILES = 300;
/** Files larger than this are listed but not returned as UTF-8 text. */
export const MAX_TEXT_BYTES = 512 * 1024;
const MAX_DEPTH = 32;

const isTree = (entry: ArtifactTreeEntry) => entry.type === "tree";
const isBlob = (entry: ArtifactTreeEntry) =>
	entry.type === "blob" || entry.type === "exec" || entry.type === "symlink";

/** Files that differ between two trees, skipping identical subtrees by hash. */
export async function diffTrees(
	repo: GitRead,
	base: string | null,
	head: string | null,
	maxFiles = MAX_FILES,
): Promise<{ files: ChangedFile[]; truncated: boolean }> {
	const files: ChangedFile[] = [];
	let truncated = false;
	const read = async (hash: string | null) =>
		hash ? ((await repo.readTree(hash)) ?? []) : [];
	const walk = async (
		prefix: string,
		left: string | null,
		right: string | null,
		depth: number,
	): Promise<void> => {
		if (left === right || truncated) return;
		if (depth > MAX_DEPTH) {
			truncated = true;
			return;
		}
		const [before, after] = await Promise.all([read(left), read(right)]);
		const names = [
			...new Set([...before, ...after].map((entry) => entry.name)),
		].sort();
		for (const name of names) {
			if (files.length >= maxFiles) {
				truncated = true;
				return;
			}
			const old = before.find((entry) => entry.name === name);
			const next = after.find((entry) => entry.name === name);
			if (old?.hash === next?.hash && old?.type === next?.type) continue;
			const path = prefix ? `${prefix}/${name}` : name;
			if ((old && isTree(old)) || (next && isTree(next))) {
				await walk(
					path,
					old && isTree(old) ? old.hash : null,
					next && isTree(next) ? next.hash : null,
					depth + 1,
				);
			}
			const oldBlob = old && isBlob(old) ? old : null;
			const newBlob = next && isBlob(next) ? next : null;
			if (oldBlob || newBlob) {
				files.push({
					path,
					status: !oldBlob
						? "added"
						: !newBlob
							? "deleted"
							: "modified",
					oldOid: oldBlob?.hash ?? null,
					newOid: newBlob?.hash ?? null,
				});
			}
		}
	};
	await walk("", base, head, 0);
	return { files, truncated };
}

/** The blob OID at `path` in a tree, or null. */
export async function blobAt(
	repo: GitRead,
	tree: string,
	path: string,
): Promise<string | null> {
	let current = tree;
	const parts = path.split("/");
	for (const [index, part] of parts.entries()) {
		const entries = await repo.readTree(current);
		const entry = entries?.find((item) => item.name === part);
		if (!entry) return null;
		if (index === parts.length - 1)
			return isBlob(entry) ? entry.hash : null;
		if (!isTree(entry)) return null;
		current = entry.hash;
	}
	return null;
}

/** Reads a blob as UTF-8 text, flagging binary or oversized blobs. */
export async function blobText(repo: GitRead, oid: string | null) {
	const none = { text: null, size: 0, binary: false, tooLarge: false };
	if (!oid) return none;
	const blob = await repo.readBlob(oid);
	if (!blob) return none;
	const size = blob.size;
	if (size > MAX_TEXT_BYTES) {
		return { text: null, size, binary: false, tooLarge: true };
	}
	const bytes = new Uint8Array(await blob.arrayBuffer());
	if (bytes.subarray(0, 8000).includes(0)) {
		return { text: null, size, binary: true, tooLarge: false };
	}
	return {
		text: new TextDecoder().decode(bytes),
		size,
		binary: false,
		tooLarge: false,
	};
}

/** The tree OID at `path` ("" for root) under a root tree, or null. */
export async function treeAt(
	repo: GitRead,
	tree: string,
	path: string,
): Promise<string | null> {
	let current = tree;
	for (const part of path ? path.split("/") : []) {
		const entries = await repo.readTree(current);
		const entry = entries?.find((item) => item.name === part);
		if (!entry || !isTree(entry)) return null;
		current = entry.hash;
	}
	return current;
}
