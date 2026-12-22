export type DiffLineKind = "context" | "add" | "del";

export type DiffLine = {
	readonly kind: DiffLineKind;
	readonly oldLine: number | null;
	readonly newLine: number | null;
	readonly text: string;
};

export type DiffHunk = {
	readonly header: string;
	readonly oldStart: number;
	readonly oldCount: number;
	readonly newStart: number;
	readonly newCount: number;
	readonly lines: readonly DiffLine[];
};

export type LineDiffResult = {
	readonly hunks: readonly DiffHunk[];
	readonly additions: number;
	readonly deletions: number;
	readonly approximate: boolean;
};

const MAX_LCS_CELLS = 400_000;

export function shortSha(sha: string | null | undefined): string {
	if (!sha) return "—";
	return sha.slice(0, 7);
}

export function firstLine(message: string): string {
	const index = message.indexOf("\n");
	return (index === -1 ? message : message.slice(0, index)).trim();
}

export function restLines(message: string): string {
	const index = message.indexOf("\n");
	return index === -1 ? "" : message.slice(index + 1).trim();
}

export function splitLines(text: string): string[] {
	if (text === "") return [];
	const normalized = text.replace(/\r\n/g, "\n");
	const lines = normalized.split("\n");
	if (lines.length > 0 && lines[lines.length - 1] === "") {
		lines.pop();
	}
	return lines;
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatHunkHeader(
	oldStart: number,
	oldCount: number,
	newStart: number,
	newCount: number,
): string {
	return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
}

function buildHunks(
	edits: readonly DiffLine[],
	contextLines: number,
): DiffHunk[] {
	const changedIndices: number[] = [];
	for (let i = 0; i < edits.length; i++) {
		if (edits[i]!.kind !== "context") changedIndices.push(i);
	}
	if (changedIndices.length === 0) return [];

	const ranges: { start: number; end: number }[] = [];
	for (const index of changedIndices) {
		const start = Math.max(0, index - contextLines);
		const end = Math.min(edits.length - 1, index + contextLines);
		const prev = ranges[ranges.length - 1];
		if (prev && start <= prev.end + 1) {
			prev.end = end;
		} else {
			ranges.push({ start, end });
		}
	}

	return ranges.map(({ start, end }) => {
		const slice = edits.slice(start, end + 1);
		let oldStart = 0;
		let oldCount = 0;
		let newStart = 0;
		let newCount = 0;
		for (const line of slice) {
			if (line.oldLine !== null) {
				if (oldStart === 0) oldStart = line.oldLine;
				oldCount++;
			}
			if (line.newLine !== null) {
				if (newStart === 0) newStart = line.newLine;
				newCount++;
			}
		}
		return {
			header: formatHunkHeader(oldStart, oldCount, newStart, newCount),
			oldStart,
			oldCount,
			newStart,
			newCount,
			lines: slice,
		};
	});
}

/**
 * Dependency-free unified line diff between two file strings (either side may
 * be `null` for added or deleted files). Falls back to an approximate block
 * diff when the changed span exceeds `MAX_LCS_CELLS` so large files stay fast.
 */
export function diffLines(
	oldText: string | null,
	newText: string | null,
	contextLines = 3,
): LineDiffResult {
	const oldLines = oldText !== null ? splitLines(oldText) : [];
	const newLines = newText !== null ? splitLines(newText) : [];

	if (oldLines.length === 0 && newLines.length === 0) {
		return { hunks: [], additions: 0, deletions: 0, approximate: false };
	}

	// Trim matching prefix and suffix so LCS only runs on the changed core.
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

	const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
	const newMid = newLines.slice(prefix, newLines.length - suffix);

	if (oldMid.length === 0 && newMid.length === 0) {
		return { hunks: [], additions: 0, deletions: 0, approximate: false };
	}

	const edits: DiffLine[] = [];
	for (let i = 0; i < prefix; i++) {
		edits.push({
			kind: "context",
			oldLine: i + 1,
			newLine: i + 1,
			text: oldLines[i]!,
		});
	}

	let additions = 0;
	let deletions = 0;
	let approximate = false;

	if (oldMid.length * newMid.length > MAX_LCS_CELLS) {
		approximate = true;
		for (let i = 0; i < oldMid.length; i++) {
			edits.push({
				kind: "del",
				oldLine: prefix + i + 1,
				newLine: null,
				text: oldMid[i]!,
			});
			deletions++;
		}
		for (let j = 0; j < newMid.length; j++) {
			edits.push({
				kind: "add",
				oldLine: null,
				newLine: prefix + j + 1,
				text: newMid[j]!,
			});
			additions++;
		}
	} else {
		const m = oldMid.length;
		const n = newMid.length;
		const cols = n + 1;
		const dp = new Uint32Array((m + 1) * cols);

		for (let i = m - 1; i >= 0; i--) {
			const rowOffset = i * cols;
			const nextRowOffset = (i + 1) * cols;
			for (let j = n - 1; j >= 0; j--) {
				if (oldMid[i] === newMid[j]) {
					dp[rowOffset + j] = dp[nextRowOffset + j + 1]! + 1;
				} else {
					const down = dp[nextRowOffset + j]!;
					const right = dp[rowOffset + j + 1]!;
					dp[rowOffset + j] = down >= right ? down : right;
				}
			}
		}

		let i = 0;
		let j = 0;
		while (i < m && j < n) {
			if (oldMid[i] === newMid[j]) {
				edits.push({
					kind: "context",
					oldLine: prefix + i + 1,
					newLine: prefix + j + 1,
					text: oldMid[i]!,
				});
				i++;
				j++;
			} else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
				edits.push({
					kind: "del",
					oldLine: prefix + i + 1,
					newLine: null,
					text: oldMid[i]!,
				});
				deletions++;
				i++;
			} else {
				edits.push({
					kind: "add",
					oldLine: null,
					newLine: prefix + j + 1,
					text: newMid[j]!,
				});
				additions++;
				j++;
			}
		}
		while (i < m) {
			edits.push({
				kind: "del",
				oldLine: prefix + i + 1,
				newLine: null,
				text: oldMid[i]!,
			});
			deletions++;
			i++;
		}
		while (j < n) {
			edits.push({
				kind: "add",
				oldLine: null,
				newLine: prefix + j + 1,
				text: newMid[j]!,
			});
			additions++;
			j++;
		}
	}

	for (let k = 0; k < suffix; k++) {
		const oldIndex = oldLines.length - suffix + k;
		const newIndex = newLines.length - suffix + k;
		edits.push({
			kind: "context",
			oldLine: oldIndex + 1,
			newLine: newIndex + 1,
			text: oldLines[oldIndex]!,
		});
	}

	return {
		hunks: buildHunks(edits, contextLines),
		additions,
		deletions,
		approximate,
	};
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parses a unified diff patch string (such as `ArtifactDiffFile.patch` from
 * `@cloudflare/artifacts/react`) into structured `DiffHunk[]` for rendering.
 */
export function parseUnifiedPatch(patch: string): DiffHunk[] {
	if (!patch) return [];
	const rawLines = patch.replace(/\r\n/g, "\n").split("\n");
	const hunks: DiffHunk[] = [];
	let current: {
		header: string;
		oldStart: number;
		oldCount: number;
		newStart: number;
		newCount: number;
		lines: DiffLine[];
	} | null = null;
	let oldLine = 0;
	let newLine = 0;

	for (const raw of rawLines) {
		const match = HUNK_HEADER_RE.exec(raw);
		if (match) {
			const oldStart = Number(match[1]);
			const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
			const newStart = Number(match[3]);
			const newCount = match[4] !== undefined ? Number(match[4]) : 1;
			current = {
				header: raw,
				oldStart,
				oldCount,
				newStart,
				newCount,
				lines: [],
			};
			hunks.push(current);
			oldLine = oldStart;
			newLine = newStart;
			continue;
		}
		if (!current) continue;
		if (raw.startsWith("+")) {
			current.lines.push({
				kind: "add",
				oldLine: null,
				newLine: newLine++,
				text: raw.slice(1),
			});
		} else if (raw.startsWith("-")) {
			current.lines.push({
				kind: "del",
				oldLine: oldLine++,
				newLine: null,
				text: raw.slice(1),
			});
		} else if (raw.startsWith(" ")) {
			current.lines.push({
				kind: "context",
				oldLine: oldLine++,
				newLine: newLine++,
				text: raw.slice(1),
			});
		}
	}

	return hunks;
}
