/**
 * Computes which commits belong to a pull request and its diff base, given
 * the PR's first-parent history (newest first, with parents), recent default
 * branch commits, and the commit the PR was opened from.
 */
export function prRange(
	headHistory: readonly { hash: string; parents?: readonly string[] }[],
	mainCommits: ReadonlySet<string>,
	openedFrom: string,
): { base: string; own: number; found: boolean } {
	const onMain = (hash: string) =>
		hash === openedFrom || mainCommits.has(hash);
	let merged: string | null = null;
	for (const [index, commit] of headHistory.entries()) {
		if (onMain(commit.hash)) {
			return { base: merged ?? commit.hash, own: index, found: true };
		}
		if (merged === null && commit.parents && commit.parents.length > 1) {
			merged = commit.parents.slice(1).find(onMain) ?? null;
		}
	}
	return merged !== null
		? { base: merged, own: headHistory.length, found: true }
		: { base: openedFrom, own: headHistory.length, found: false };
}
