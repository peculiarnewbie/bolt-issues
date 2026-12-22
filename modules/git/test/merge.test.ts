import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	compareHistory,
	mergeTrees,
	objectId,
	writeCommit,
	writePack,
} from "../src/index";
import type { ArtifactTreeEntry } from "../src/artifacts";

// Checked against Git itself, on histories made at random.

const dir = mkdtempSync(join(tmpdir(), "merge-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function git(args: string[], input?: string | Uint8Array) {
	const run = Bun.spawnSync(["git", ...args], {
		cwd: dir,
		stdin: input === undefined ? "ignore" : Buffer.from(input),
		env: {
			PATH: process.env.PATH!,
			HOME: dir,
			GIT_CONFIG_GLOBAL: "/dev/null",
		},
	});
	return { ok: run.exitCode === 0, out: run.stdout.toString() };
}
const must = (args: string[], input?: string | Uint8Array) => {
	const { ok, out } = git(args, input);
	if (!ok) throw new Error(`git ${args.join(" ")} failed`);
	return out.trim();
};
must(["init", "-q", "-b", "main"]);

/** Enough of Artifacts, over a real repository. */
const repo = {
	async readTree(hash: string): Promise<ArtifactTreeEntry[] | null> {
		return must(["ls-tree", "-z", hash])
			.split("\0")
			.filter(Boolean)
			.map((line) => {
				const [, mode, type, id, name] =
					/^(\d+) (\w+) ([0-9a-f]+)\t([^]+)$/.exec(line)!;
				return { mode, type, hash: id, name } as ArtifactTreeEntry;
			});
	},
	async log({ ref, limit = 100 }: { ref?: string; limit?: number } = {}) {
		return must([
			"log",
			"--first-parent",
			`-${limit}`,
			"--format=%H %T %ct %P",
			ref!,
		])
			.split("\n")
			.map((line) => {
				const [hash, treeHash, at, ...parents] = line.split(" ");
				return {
					hash: hash!,
					treeHash: treeHash!,
					message: "",
					author: { name: "", email: "" },
					authoredAt: Number(at),
					committedAt: Number(at),
					parents: parents.filter(Boolean),
				};
			});
	},
};

// The same runs every time.
let seed = 7;
const random = (below: number) => {
	seed = (seed * 48271) % 2147483647;
	return seed % below;
};
type Files = Map<string, string>;
const PATHS = ["a", "a.b", "a-b", "lib/a", "lib/b", "lib/deep/a", "é", "z/y/x"];
function change(files: Files): Files {
	const next = new Map(files);
	for (let i = 0; i <= random(3); i++) {
		const path = PATHS[random(PATHS.length)]!;
		if (random(4) === 0) next.delete(path);
		else next.set(path, `${random(6)}\n`);
	}
	return next;
}
let imported = 0;
/** Commits written with fast-import, which needs one process for them all. */
function commit(files: Files, parents: string[], at: number) {
	const mark = `refs/heads/t${++imported}`;
	const blob = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
	must(
		["fast-import", "--quiet", "--force"],
		`commit ${mark}\ncommitter Jane <jane@example.com> ${at} +0000\n${blob("x")}` +
			(parents[0] ? `from ${parents[0]}\n` : "") +
			parents
				.slice(1)
				.map((parent) => `merge ${parent}\n`)
				.join("") +
			"deleteall\n" +
			[...files]
				.map(([path, text]) => `M 100644 inline ${path}\n${blob(text)}`)
				.join(""),
	);
	return must(["rev-parse", mark]);
}

describe("merging", () => {
	test("finds the same common ancestors as Git", async () => {
		const made: string[] = [commit(new Map([["a", "1"]]), [], 1000)];
		for (let i = 1; i < 40; i++) {
			const parents = new Set([
				made[Math.max(0, made.length - 1 - random(4))]!,
			]);
			if (random(3) === 0) parents.add(made[random(made.length)]!);
			// Some dates go backwards, as rebased commits' do.
			const at = 1000 + i * 10 - (random(5) === 0 ? 200 : 0);
			made.push(commit(new Map([["a", `${i}`]]), [...parents], at));
		}
		for (let i = 0; i < 40; i++) {
			const one = made[random(made.length)]!;
			const two = made[random(made.length)]!;
			const { bases, ahead } = await compareHistory(repo, one, two);
			const expected = must(["merge-base", "--all", one, two])
				.split("\n")
				.sort();
			expect(bases.sort()).toEqual(expected);
			// It may list a commit the other side has, but never miss one.
			for (const hash of must(["rev-list", one, `^${two}`])
				.split("\n")
				.filter(Boolean))
				expect(ahead.has(hash)).toBe(true);
		}
	});

	test("makes the same folders as Git, or says there's a conflict", async () => {
		let clean = 0;
		let conflicted = 0;
		for (let i = 0; i < 60; i++) {
			const start: Files = new Map(
				PATHS.filter(() => random(3)).map((path) => [path, "0\n"]),
			);
			const base = commit(start, [], 1000);
			const ours = commit(change(start), [base], 1001);
			const theirs = commit(change(start), [base], 1002);
			const tree = (at: string) => must(["rev-parse", `${at}^{tree}`]);
			const mine = await mergeTrees(
				repo,
				tree(base),
				tree(ours),
				tree(theirs),
			);
			const real = git([
				"-c",
				"merge.renames=false",
				"merge-tree",
				"--write-tree",
				ours,
				theirs,
			]);
			if (mine.conflicts.length) {
				conflicted++;
				continue;
			}
			// Whatever is clean here is clean in Git, with the same result.
			expect(real.ok).toBe(true);
			expect(mine.tree).toBe(real.out.trim());
			clean++;

			const made = writeCommit({
				tree: mine.tree,
				parents: [ours, theirs],
				author: { name: "Jane <\nDoe>", email: "jane@example.com" },
				at: new Date(2_000_000),
				message: "Merge\r\n\r\nWhy",
			});
			must(
				["unpack-objects", "-q", "--strict"],
				await writePack([...mine.objects.values(), made]),
			);
			const id = await objectId(made);
			expect(must(["log", "-1", "--format=%P|%T|%an|%B", id])).toBe(
				`${ours} ${theirs}|${mine.tree}|Jane  Doe|Merge\n\nWhy`,
			);
		}
		expect(clean).toBeGreaterThan(15);
		expect(conflicted).toBeGreaterThan(5);
		must(["fsck", "--strict", "--no-dangling"]);
	});

	test("won't rewrite a folder it can't read exactly", async () => {
		const files: Files = new Map([["a", "0\n"]]);
		const base = commit(files, [], 1000);
		const tree = must(["rev-parse", `${base}^{tree}`]);
		const lossy = {
			readTree: async (hash: string) =>
				(await repo.readTree(hash))!.map((entry) => ({
					...entry,
					name: "\ufffd",
				})),
		};
		expect(mergeTrees(lossy, tree, tree, tree)).rejects.toThrow(
			"Merge it with Git instead",
		);
	});
});
