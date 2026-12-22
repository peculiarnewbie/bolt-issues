import { diffArrays } from "diff";
import { blobText, type GitRead } from "./changes";
import { walkPathHistory } from "./git-read";
import type { Blame, CommitSummary, HistoryState } from "./schemas";

/** File versions blame reads, newest first; older lines go to the oldest. */
export const BLAME_VERSIONS = 100;
const MAX_EDITS = 5_000;

export type FileVersion = {
	readonly commit: CommitSummary;
	readonly status: "added" | "modified" | "deleted";
	readonly oid: string | null;
};

const lines = (text: string) => {
	const all = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
	return text === "" ? [] : all;
};

/**
 * Attributes each 1-based line of the newest version to the version that last
 * changed it by diffing consecutive versions back in time.
 */
export async function blameVersions(
	repo: GitRead,
	versions: readonly FileVersion[],
	state: HistoryState,
): Promise<Blame | null> {
	const newest = versions[0];
	if (!newest || newest.status === "deleted" || !newest.oid) return null;
	const read = async (oid: string | null) => {
		const blob = await blobText(repo, oid);
		return blob.text === null ? null : lines(blob.text);
	};
	const first = await read(newest.oid);
	if (!first) return { state, ranges: [], commits: [] };

	const position = first.map((_, index) => index);
	const owner: (string | null)[] = first.map(() => null);
	const commits = new Map<string, CommitSummary>();
	let unresolved = first.length;
	let current = first;
	let last = newest;
	let guessed = false;

	const claim = (commit: CommitSummary, test: (line: number) => boolean) => {
		for (const [line, at] of position.entries()) {
			if (owner[line] !== null || !test(at)) continue;
			owner[line] = commit.hash;
			unresolved--;
			commits.set(commit.hash, commit);
		}
	};

	for (const [index, version] of versions.entries()) {
		if (unresolved === 0) break;
		last = version;
		if (version.status === "added") {
			claim(version.commit, () => true);
			break;
		}
		const older = versions[index + 1];
		if (!older || index + 1 >= BLAME_VERSIONS) break;
		const previous = await read(older.oid);
		if (!previous) break;
		const changes = diffArrays(previous, current, {
			maxEditLength: MAX_EDITS,
		});
		if (!changes) {
			guessed = true;
			claim(version.commit, () => true);
			break;
		}
		const toOlder = new Int32Array(current.length).fill(-1);
		let oldIndex = 0;
		let newIndex = 0;
		for (const change of changes) {
			if (change.added) newIndex += change.count;
			else if (change.removed) oldIndex += change.count;
			else {
				for (let step = 0; step < change.count; step++) {
					toOlder[newIndex++] = oldIndex++;
				}
			}
		}
		claim(version.commit, (at) => toOlder[at] === -1);
		for (const [line, at] of position.entries()) {
			if (owner[line] === null) position[line] = toOlder[at]!;
		}
		current = previous;
	}

	if (unresolved > 0) {
		guessed = true;
		claim(last.commit, () => true);
	}

	const ranges: { start: number; count: number; commit: string }[] = [];
	for (const [index, hash] of owner.entries()) {
		const range = ranges.at(-1);
		if (range && range.commit === hash) range.count++;
		else ranges.push({ start: index + 1, count: 1, commit: hash! });
	}
	return {
		state: guessed && state === "ready" ? "partial" : state,
		ranges,
		commits: [...commits.values()],
	};
}

/** Walk-based blame fallback when a commit is off the indexed default branch. */
export async function walkBlame(
	repo: GitRead,
	at: string | null,
	path: string,
	defaultBranch = "main",
): Promise<Blame | null> {
	const history = await walkPathHistory(
		repo,
		at,
		path,
		"file",
		null,
		BLAME_VERSIONS,
		defaultBranch,
	);
	if (!history) return null;
	if (history.items.length === 0 && history.state !== "ready") {
		return { state: "partial", ranges: [], commits: [] };
	}
	return blameVersions(
		repo,
		history.items.map((item) => ({
			commit: item.commit,
			status: item.status!,
			oid: item.newOid,
		})),
		history.state === "ready" ? "ready" : "partial",
	);
}
