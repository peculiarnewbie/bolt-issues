import { describe, expect, test } from "bun:test";
import {
	computeLineDiff,
	splitLines,
	toSplitRows,
} from "../src/components/git/diff";
import {
	commitBody,
	commitSubject,
	findReadme,
	formatBytes,
	formatPushCommands,
	formatRelativeTime,
	groupCommitsByDay,
	isRepoName,
	parentPath,
	pathBreadcrumbs,
	shortSha,
	validateCodeSearch,
	validateCommitsSearch,
	validatePullsSearch,
} from "../src/components/git/format";

describe("line diff engine", () => {
	test("handles empty and identical inputs", () => {
		expect(computeLineDiff(null, null)).toEqual({
			hunks: [],
			additions: 0,
			deletions: 0,
			truncated: false,
		});
		expect(computeLineDiff("", "")).toEqual({
			hunks: [],
			additions: 0,
			deletions: 0,
			truncated: false,
		});
		expect(computeLineDiff("a\nb\n", "a\nb\n")).toEqual({
			hunks: [],
			additions: 0,
			deletions: 0,
			truncated: false,
		});
	});

	test("computes added and deleted files", () => {
		const added = computeLineDiff(null, "one\ntwo\nthree\n");
		expect(added.additions).toBe(3);
		expect(added.deletions).toBe(0);
		expect(added.hunks).toHaveLength(1);
		expect(added.hunks[0]!.header).toBe("@@ -0,0 +1,3 @@");
		expect(added.hunks[0]!.lines.map((l) => l.kind)).toEqual([
			"added",
			"added",
			"added",
		]);

		const deleted = computeLineDiff("one\ntwo\n", null);
		expect(deleted.additions).toBe(0);
		expect(deleted.deletions).toBe(2);
		expect(deleted.hunks).toHaveLength(1);
		expect(deleted.hunks[0]!.header).toBe("@@ -1,2 +0,0 @@");
	});

	test("separates distant changes into distinct hunks with context", () => {
		const base = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
		const next = [...base];
		next[1] = "line 2 edited";
		next[17] = "line 18 edited";
		next.splice(18, 0, "line 18.5 inserted");

		const result = computeLineDiff(base.join("\n"), next.join("\n"), {
			context: 2,
		});
		expect(result.additions).toBe(3);
		expect(result.deletions).toBe(2);
		expect(result.hunks).toHaveLength(2);
		expect(result.hunks[0]!.oldStart).toBe(1);
		expect(
			result.hunks[0]!.lines.some((l) => l.text === "line 2 edited"),
		).toBe(true);
		expect(result.hunks[1]!.oldStart).toBe(16);
		expect(
			result.hunks[1]!.lines.some(
				(l) => l.kind === "added" && l.text === "line 18.5 inserted",
			),
		).toBe(true);
	});

	test("normalizes CRLF and strips a single trailing newline", () => {
		expect(splitLines("a\r\nb\r\n")).toEqual(["a", "b"]);
		expect(computeLineDiff("a\r\nb\r\n", "a\nb\n").hunks).toEqual([]);
	});

	test("truncates when maxLines is exceeded", () => {
		const big = Array.from({ length: 30 }, (_, i) => `row ${i}`).join("\n");
		const result = computeLineDiff(null, big, { maxLines: 10 });
		expect(result.truncated).toBe(true);
		expect(result.hunks[0]!.lines).toHaveLength(10);
	});

	test("pairs consecutive removed and added lines for split view", () => {
		const result = computeLineDiff("a\nb\nc\nd\n", "a\nb1\nb2\nc\nd\n", {
			context: 1,
		});
		const rows = toSplitRows(result.hunks[0]!.lines);
		expect(rows[0]).toEqual({
			left: { kind: "context", oldLine: 1, newLine: 1, text: "a" },
			right: { kind: "context", oldLine: 1, newLine: 1, text: "a" },
		});
		expect(rows[1]!.left?.kind).toBe("removed");
		expect(rows[1]!.right?.kind).toBe("added");
		expect(rows[2]!.left).toBeNull();
		expect(rows[2]!.right?.text).toBe("b2");
	});
});

describe("git formatting and search helpers", () => {
	test("validates repository names and formats SHAs and messages", () => {
		expect(isRepoName("web")).toBe(true);
		expect(isRepoName("acme-api-2")).toBe(true);
		expect(isRepoName("BadName")).toBe(false);
		expect(isRepoName("../etc")).toBe(false);

		expect(shortSha("0123456789abcdef0123456789abcdef01234567")).toBe(
			"0123456789",
		);
		expect(shortSha(null)).toBe("—");

		expect(commitSubject("Fix bug\n\nDetailed explanation")).toBe(
			"Fix bug",
		);
		expect(commitBody("Fix bug\n\nDetailed explanation")).toBe(
			"Detailed explanation",
		);
		expect(commitBody("Single line")).toBe("");
	});

	test("builds breadcrumbs, parent paths, and finds README files", () => {
		expect(pathBreadcrumbs("")).toEqual([]);
		expect(pathBreadcrumbs("/src/components/app.tsx/")).toEqual([
			{ name: "src", path: "src" },
			{ name: "components", path: "src/components" },
			{ name: "app.tsx", path: "src/components/app.tsx" },
		]);
		expect(parentPath("src/components/app.tsx")).toBe("src/components");
		expect(parentPath("README.md")).toBe("");

		const readme = findReadme([
			{ name: "src", path: "src", kind: "directory", oid: "1" },
			{ name: "README.md", path: "README.md", kind: "file", oid: "2" },
		]);
		expect(readme?.name).toBe("README.md");
	});

	test("formats bytes, relative times, day groups, and credential commands", () => {
		expect(formatBytes(512)).toBe("512 B");
		expect(formatBytes(2048)).toBe("2.0 KB");
		expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");

		const now = new Date("2026-06-15T12:00:00Z");
		expect(formatRelativeTime("2026-06-15T11:59:45Z", now)).toBe(
			"just now",
		);
		expect(formatRelativeTime("2026-06-15T11:50:00Z", now)).toContain("10");

		const groups = groupCommitsByDay(
			[
				{ id: 1, at: "2026-06-15T10:00:00Z" },
				{ id: 2, at: "2026-06-15T09:00:00Z" },
				{ id: 3, at: "2026-06-14T15:00:00Z" },
			],
			(x) => x.at,
		);
		expect(groups).toHaveLength(2);
		expect(groups[0]!.items.map((x) => x.id)).toEqual([1, 2]);
		expect(groups[1]!.items.map((x) => x.id)).toEqual([3]);

		const pushCmd = formatPushCommands({
			mode: "write",
			remote: "https://example.com/api/repos/web/prs/3/git",
			ref: "refs/pr/3/head",
			token: "bolt_pr_abc",
			expiresAt: "2026-06-15T12:10:00Z",
		});
		expect(pushCmd).toContain("Authorization: Bearer bolt_pr_abc");
		expect(pushCmd).toContain(
			"push https://example.com/api/repos/web/prs/3/git HEAD:refs/pr/3/head",
		);

		const readCmd = formatPushCommands({
			mode: "read",
			remote: "https://artifacts.example.com/web.git",
			ref: "refs/pr/3/head",
			token: "read_tok",
			expiresAt: "2026-06-15T12:10:00Z",
		});
		expect(readCmd).toContain(
			"fetch https://artifacts.example.com/web.git refs/pr/3/head",
		);
		expect(readCmd).toContain("git checkout FETCH_HEAD");
	});

	test("validates route search params cleanly", () => {
		expect(
			validateCodeSearch({
				ref: " main ",
				path: "/src/ui/",
				file: "/src/ui/a.ts",
				blame: "true",
			}),
		).toEqual({
			ref: "main",
			path: "src/ui",
			file: "src/ui/a.ts",
			blame: true,
		});
		expect(validateCodeSearch({ blame: "false", ref: "   " })).toEqual({});

		expect(
			validateCommitsSearch({
				author: "jane@acme.test",
				path: "/README.md",
				kind: "file",
			}),
		).toEqual({
			author: "jane@acme.test",
			path: "README.md",
			kind: "file",
		});
		expect(validateCommitsSearch({ kind: "invalid" })).toEqual({});

		expect(
			validatePullsSearch({ status: "merged", draft: "only" }),
		).toEqual({
			status: "merged",
			draft: "only",
		});
		expect(
			validatePullsSearch({ status: "unknown", draft: "nope" }),
		).toEqual({});
	});
});
