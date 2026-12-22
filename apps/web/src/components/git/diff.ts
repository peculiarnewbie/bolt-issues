export type DiffLineKind = "context" | "added" | "removed";

export type DiffLine = {
	kind: DiffLineKind;
	oldLine: number | null;
	newLine: number | null;
	text: string;
};

export type DiffHunk = {
	oldStart: number;
	oldCount: number;
	newStart: number;
	newCount: number;
	header: string;
	lines: DiffLine[];
};

export type FileDiffResult = {
	hunks: DiffHunk[];
	additions: number;
	deletions: number;
	truncated: boolean;
};

export type SplitDiffRow = {
	left: DiffLine | null;
	right: DiffLine | null;
};

const MAX_EDIT_DISTANCE = 1500;
const MAX_RENDER_LINES = 6000;

/** Splits text into lines, stripping one trailing newline to match Git. */
export function splitLines(text: string | null): string[] {
	if (text === null || text === "") return [];
	const normalized = text.replace(/\r\n/g, "\n");
	const parts = normalized.split("\n");
	if (parts.length > 0 && parts[parts.length - 1] === "") {
		parts.pop();
	}
	return parts;
}

type Op = { kind: DiffLineKind; text: string };

/**
 * Myers O(ND) shortest-edit-script on two slices of lines.
 * Falls back to a delete-then-insert block if the edit distance exceeds the budget.
 */
function myersDiff(
	a: readonly string[],
	b: readonly string[],
): { ops: Op[]; fallback: boolean } {
	const n = a.length;
	const m = b.length;
	const max = Math.min(n + m, MAX_EDIT_DISTANCE);
	const offset = max;
	const v = new Int32Array(2 * max + 1);
	v.fill(-1);
	v[offset + 1] = 0;

	const trace: Int32Array[] = [];

	for (let d = 0; d <= max; d++) {
		trace.push(v.slice());
		for (let k = -d; k <= d; k += 2) {
			const idx = offset + k;
			let x: number;
			if (k === -d || (k !== d && v[idx - 1]! < v[idx + 1]!)) {
				x = v[idx + 1]!;
			} else {
				x = v[idx - 1]! + 1;
			}
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[idx] = x;
			if (x >= n && y >= m) {
				// Backtrack through trace to collect operations.
				const ops: Op[] = [];
				let bx = n;
				let by = m;
				for (let step = d; step > 0; step--) {
					const prev = trace[step]!;
					const bk = bx - by;
					let prevK: number;
					if (
						bk === -step ||
						(bk !== step &&
							prev[offset + bk - 1]! < prev[offset + bk + 1]!)
					) {
						prevK = bk + 1;
					} else {
						prevK = bk - 1;
					}
					const prevX = prev[offset + prevK]!;
					const prevY = prevX - prevK;
					while (bx > prevX && by > prevY) {
						ops.push({ kind: "context", text: a[bx - 1]! });
						bx--;
						by--;
					}
					if (bx === prevX) {
						ops.push({ kind: "added", text: b[by - 1]! });
						by--;
					} else {
						ops.push({ kind: "removed", text: a[bx - 1]! });
						bx--;
					}
				}
				while (bx > 0 && by > 0) {
					ops.push({ kind: "context", text: a[bx - 1]! });
					bx--;
					by--;
				}
				ops.reverse();
				return { ops, fallback: false };
			}
		}
	}

	// Edit distance exceeded budget: emit removals then additions.
	const ops: Op[] = [];
	for (const line of a) ops.push({ kind: "removed", text: line });
	for (const line of b) ops.push({ kind: "added", text: line });
	return { ops, fallback: true };
}

/**
 * Computes unified diff hunks from before/after text without external deps.
 */
export function computeLineDiff(
	oldText: string | null,
	newText: string | null,
	options: { context?: number; maxLines?: number } = {},
): FileDiffResult {
	const context = options.context ?? 3;
	const maxLines = options.maxLines ?? MAX_RENDER_LINES;

	const oldLines = splitLines(oldText);
	const newLines = splitLines(newText);

	if (oldLines.length === 0 && newLines.length === 0) {
		return { hunks: [], additions: 0, deletions: 0, truncated: false };
	}

	// Trim identical prefix & suffix in O(N).
	let prefix = 0;
	const minLen = Math.min(oldLines.length, newLines.length);
	while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
		prefix++;
	}

	let suffix = 0;
	while (
		suffix < minLen - prefix &&
		oldLines[oldLines.length - 1 - suffix] ===
			newLines[newLines.length - 1 - suffix]
	) {
		suffix++;
	}

	if (
		prefix + suffix === oldLines.length &&
		prefix + suffix === newLines.length
	) {
		return { hunks: [], additions: 0, deletions: 0, truncated: false };
	}

	const midOld = oldLines.slice(prefix, oldLines.length - suffix);
	const midNew = newLines.slice(prefix, newLines.length - suffix);

	const { ops: midOps } = myersDiff(midOld, midNew);

	const allLines: DiffLine[] = [];
	let oldNum = 1;
	let newNum = 1;
	let additions = 0;
	let deletions = 0;

	for (let i = 0; i < prefix; i++) {
		allLines.push({
			kind: "context",
			oldLine: oldNum++,
			newLine: newNum++,
			text: oldLines[i]!,
		});
	}
	for (const op of midOps) {
		if (op.kind === "context") {
			allLines.push({
				kind: "context",
				oldLine: oldNum++,
				newLine: newNum++,
				text: op.text,
			});
		} else if (op.kind === "removed") {
			deletions++;
			allLines.push({
				kind: "removed",
				oldLine: oldNum++,
				newLine: null,
				text: op.text,
			});
		} else {
			additions++;
			allLines.push({
				kind: "added",
				oldLine: null,
				newLine: newNum++,
				text: op.text,
			});
		}
	}
	for (let i = oldLines.length - suffix; i < oldLines.length; i++) {
		allLines.push({
			kind: "context",
			oldLine: oldNum++,
			newLine: newNum++,
			text: oldLines[i]!,
		});
	}

	// Group changed lines into hunks with surrounding context.
	const changeIndices: number[] = [];
	for (let i = 0; i < allLines.length; i++) {
		if (allLines[i]!.kind !== "context") changeIndices.push(i);
	}
	if (changeIndices.length === 0) {
		return { hunks: [], additions: 0, deletions: 0, truncated: false };
	}

	const ranges: [number, number][] = [];
	let start = Math.max(0, changeIndices[0]! - context);
	let end = Math.min(allLines.length - 1, changeIndices[0]! + context);

	for (let i = 1; i < changeIndices.length; i++) {
		const nextStart = Math.max(0, changeIndices[i]! - context);
		const nextEnd = Math.min(
			allLines.length - 1,
			changeIndices[i]! + context,
		);
		if (nextStart <= end + 1) {
			end = nextEnd;
		} else {
			ranges.push([start, end]);
			start = nextStart;
			end = nextEnd;
		}
	}
	ranges.push([start, end]);

	const hunks: DiffHunk[] = [];
	let emitted = 0;
	let truncated = false;

	for (const [rStart, rEnd] of ranges) {
		const slice = allLines.slice(rStart, rEnd + 1);
		if (emitted + slice.length > maxLines) {
			const remaining = Math.max(0, maxLines - emitted);
			truncated = true;
			if (remaining === 0) break;
			hunks.push(buildHunk(slice.slice(0, remaining)));
			break;
		}
		hunks.push(buildHunk(slice));
		emitted += slice.length;
	}

	return { hunks, additions, deletions, truncated };
}

function buildHunk(lines: DiffLine[]): DiffHunk {
	let oldStart = 0;
	let oldCount = 0;
	let newStart = 0;
	let newCount = 0;
	for (const line of lines) {
		if (line.oldLine !== null) {
			if (oldStart === 0) oldStart = line.oldLine;
			oldCount++;
		}
		if (line.newLine !== null) {
			if (newStart === 0) newStart = line.newLine;
			newCount++;
		}
	}
	const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
	return { oldStart, oldCount, newStart, newCount, header, lines };
}

/** Pairs consecutive removed and added lines for a side-by-side diff table. */
export function toSplitRows(lines: readonly DiffLine[]): SplitDiffRow[] {
	const rows: SplitDiffRow[] = [];
	let i = 0;
	while (i < lines.length) {
		const current = lines[i]!;
		if (current.kind === "context") {
			rows.push({ left: current, right: current });
			i++;
			continue;
		}
		const removed: DiffLine[] = [];
		const added: DiffLine[] = [];
		while (i < lines.length && lines[i]!.kind === "removed") {
			removed.push(lines[i]!);
			i++;
		}
		while (i < lines.length && lines[i]!.kind === "added") {
			added.push(lines[i]!);
			i++;
		}
		const len = Math.max(removed.length, added.length);
		for (let j = 0; j < len; j++) {
			rows.push({
				left: removed[j] ?? null,
				right: added[j] ?? null,
			});
		}
	}
	return rows;
}
