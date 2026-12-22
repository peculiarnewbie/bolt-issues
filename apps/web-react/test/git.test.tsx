import { describe, expect, test } from "bun:test";
import type { Me, Meta } from "@bolt-issues/client/api";
import { createArtifactsClient } from "@cloudflare/artifacts";
import { createMockArtifactsTransport } from "@cloudflare/artifacts/mock";
import { renderToStaticMarkup } from "react-dom/server";
import { createGitApiClient } from "../src/git/api";
import { CodeBrowser } from "../src/git/code-page";
import { CommitDetailView, CommitsHistory } from "../src/git/commits-page";
import {
	diffLines,
	firstLine,
	formatBytes,
	parseUnifiedPatch,
	restLines,
	shortSha,
} from "../src/git/diff";
import { ArtifactFileDiffCard, TextPairDiff } from "../src/git/diff-viewer";
import { gitModuleExtension, registerGitModule } from "../src/git";
import { PrDetailView } from "../src/git/pr-detail-page";
import { GitProvider } from "../src/git/provider";
import { PullsPage } from "../src/git/pulls-page";
import { ReposPage } from "../src/git/repos-page";
import { SettingsPage } from "../src/git/settings-page";
import {
	getEnabledModuleNavItems,
	matchEnabledModuleRoute,
} from "../src/modules";
import { RouterProvider } from "../src/router";

const SHA = "a".repeat(40);

const jane: Me = {
	id: "jane",
	name: "Jane",
	email: "jane@acme.test",
	avatarUrl: null,
	role: "admin",
	disabled: false,
	via: "web",
	permissions: ["repos.read", "repos.write", "repos.admin", "issues.read"],
};

const metaGitOn: Meta = {
	name: "ACME",
	modules: ["issues", "git"],
	signIn: ["local"],
};

const metaGitOff: Meta = {
	name: "ACME",
	modules: ["issues"],
	signIn: ["local"],
};

function makeMockTransport() {
	return createMockArtifactsTransport({
		latencyMs: 0,
		includeDefaultData: false,
		defaultNamespace: "default",
		repos: {
			default: {
				web: {
					description: "ACME web repository",
					branch: "main",
					commits: [
						{
							message:
								"Initial commit\n\nSeed README and app entry.",
							author: { name: "Jane", email: "jane@acme.test" },
							authoredAt: 1_750_000_000,
							files: {
								"README.md": "# ACME Web\n\nHello world.\n",
								"src/index.ts":
									'export const version = "1.0.0";\nconsole.log(version);\n',
							},
						},
						{
							message: "Update greeting and bump version",
							author: { name: "Jane", email: "jane@acme.test" },
							authoredAt: 1_750_003_600,
							files: {
								"README.md":
									"# ACME Web\n\nFast issue tracking and Git hosting.\n",
								"src/index.ts":
									'export const version = "1.1.0";\nconsole.log(version);\n',
								"src/helper.ts":
									"export const add = (a: number, b: number) => a + b;\n",
							},
						},
					],
					branches: {
						"feat/search": {
							from: 1,
							commits: [
								{
									message: "Add search helper",
									author: {
										name: "Alex",
										email: "alex@acme.test",
									},
									authoredAt: 1_750_007_200,
									files: {
										"README.md":
											"# ACME Web\n\nFast issue tracking and Git hosting.\n",
										"src/index.ts":
											'export const version = "1.1.0";\nconsole.log(version);\n',
										"src/helper.ts":
											"export const add = (a: number, b: number) => a + b;\nexport const sub = (a: number, b: number) => a - b;\n",
									},
								},
							],
						},
					},
					tags: {
						"v1.0.0": 0,
					},
				},
			},
		},
	});
}

describe("Git module registration & route matching", () => {
	test("registers nav item and matches all 7 Git routes when enabled", () => {
		registerGitModule();

		expect(getEnabledModuleNavItems(metaGitOff, jane)).toEqual([]);
		const navItems = getEnabledModuleNavItems(metaGitOn, jane);
		const repoNav = navItems.find((item) => item.id === "git-repos");
		expect(repoNav).toBeDefined();
		expect(repoNav?.to).toBe("/repos");
		expect(repoNav?.icon).toBe("repo");
		expect(repoNav?.match?.("/repos")).toBe(true);
		expect(repoNav?.match?.("/repos/web/pulls/3")).toBe(true);
		expect(repoNav?.match?.("/WEB")).toBe(false);

		const readerWithoutRepos: Me = {
			...jane,
			permissions: ["issues.read"],
		};
		expect(getEnabledModuleNavItems(metaGitOn, readerWithoutRepos)).toEqual(
			[],
		);

		// Disabled module matches nothing
		expect(matchEnabledModuleRoute(metaGitOff, "/repos", "")).toBeNull();

		// All 7 routes match cleanly
		expect(matchEnabledModuleRoute(metaGitOn, "/repos", "")?.route.id).toBe(
			"git-repos-list",
		);
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web", ""),
		).toMatchObject({
			route: { id: "git-repo-code" },
			params: { repo: "web" },
		});
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/commits", ""),
		).toMatchObject({
			route: { id: "git-repo-commits" },
			params: { repo: "web" },
		});
		expect(
			matchEnabledModuleRoute(metaGitOn, `/repos/web/commits/${SHA}`, ""),
		).toMatchObject({
			route: { id: "git-repo-commit-detail" },
			params: { repo: "web", sha: SHA },
		});
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/pulls", ""),
		).toMatchObject({
			route: { id: "git-repo-pulls" },
			params: { repo: "web" },
		});
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/pulls/42", ""),
		).toMatchObject({
			route: { id: "git-repo-pr-detail" },
			params: { repo: "web", number: "42" },
		});
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/settings", ""),
		).toMatchObject({
			route: { id: "git-repo-settings" },
			params: { repo: "web" },
		});

		// Reject invalid params
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/Bad_Name", ""),
		).toBeNull();
		expect(
			matchEnabledModuleRoute(
				metaGitOn,
				"/repos/web/commits/not-sha",
				"",
			),
		).toBeNull();
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/pulls/0", ""),
		).toBeNull();
		expect(
			matchEnabledModuleRoute(metaGitOn, "/repos/web/unknown", ""),
		).toBeNull();
		expect(gitModuleExtension.routes?.length).toBe(7);
	});
});

describe("Git diff & formatting helpers", () => {
	test("computes unified line diffs for modified, added, deleted, and unchanged files", () => {
		const mod = diffLines(
			"alpha\nbeta\ngamma\n",
			"alpha\nbeta-2\ngamma\ndelta\n",
		);
		expect(mod.additions).toBe(2);
		expect(mod.deletions).toBe(1);
		expect(mod.approximate).toBe(false);
		expect(mod.hunks.length).toBe(1);
		expect(
			mod.hunks[0]?.lines.some(
				(l) => l.kind === "del" && l.text === "beta",
			),
		).toBe(true);
		expect(
			mod.hunks[0]?.lines.some(
				(l) => l.kind === "add" && l.text === "delta",
			),
		).toBe(true);

		const added = diffLines(null, "line 1\nline 2\n");
		expect(added.additions).toBe(2);
		expect(added.deletions).toBe(0);

		const deleted = diffLines("gone\n", null);
		expect(deleted.additions).toBe(0);
		expect(deleted.deletions).toBe(1);

		const identical = diffLines("same\n", "same\n");
		expect(identical.hunks).toEqual([]);
		expect(identical.additions).toBe(0);
		expect(identical.deletions).toBe(0);
	});

	test("parses unified patches and formats metadata", () => {
		const patch = [
			"--- a/src/index.ts",
			"+++ b/src/index.ts",
			"@@ -1,2 +1,2 @@",
			'-export const version = "1.0.0";',
			'+export const version = "1.1.0";',
			" console.log(version);",
		].join("\n");
		const hunks = parseUnifiedPatch(patch);
		expect(hunks.length).toBe(1);
		expect(hunks[0]?.oldStart).toBe(1);
		expect(hunks[0]?.newStart).toBe(1);
		expect(hunks[0]?.lines.map((l) => l.kind)).toEqual([
			"del",
			"add",
			"context",
		]);

		expect(shortSha(SHA)).toBe("aaaaaaa");
		expect(shortSha(null)).toBe("—");
		expect(firstLine("Title\n\nBody line")).toBe("Title");
		expect(restLines("Title\n\nBody line")).toBe("Body line");
		expect(formatBytes(512)).toBe("512 B");
		expect(formatBytes(2048)).toBe("2.0 KB");
	});
});

describe("Git API client", () => {
	test("attaches Mutation-Id headers on non-GET operations and encodes query params", async () => {
		const seen: {
			url: string;
			method: string;
			mutationId: string | null;
		}[] = [];
		const fakeFetch = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const headers = new Headers(init?.headers);
			seen.push({
				url: String(input),
				method: init?.method ?? "GET",
				mutationId: headers.get("mutation-id"),
			});
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as unknown as typeof fetch;

		const client = createGitApiClient("http://localhost", fakeFetch);
		await client.listRepos();
		await client.createRepo({ name: "web" });
		await client.updateRepoSettings("web", { requiredApprovals: 2 });
		await client.submitPrReview("web", 5, {
			verdict: "approve",
			head: SHA,
		});
		await client.createPrCredential("web", 5, "write");
		await client.listRepoChanges("web", {
			path: "src/",
			kind: "folder",
			authors: "jane@acme.test",
		});

		expect(seen[0]?.method).toBe("GET");
		expect(seen[0]?.mutationId).toBeNull();
		expect(seen[1]?.method).toBe("POST");
		expect(seen[1]?.mutationId).toBeTruthy();
		expect(seen[2]?.method).toBe("PATCH");
		expect(seen[2]?.mutationId).toBeTruthy();
		expect(seen[3]?.method).toBe("POST");
		expect(seen[3]?.mutationId).toBeTruthy();
		expect(seen[4]?.method).toBe("POST");
		expect(seen[4]?.mutationId).toBeTruthy();
		expect(seen[5]?.url).toContain("path=src%2F");
		expect(seen[5]?.url).toContain("authors=jane%40acme.test");
	});
});

describe("@cloudflare/artifacts/mock SDK integration & UI rendering", () => {
	test("reads seeded repo, refs, tree, file, commits, and renders real commit diffs", async () => {
		const transport = makeMockTransport();
		const client = createArtifactsClient({ transport });
		const repo = client.repo("default", "web");

		const refs = await repo.refs();
		expect(refs.defaultBranch).toBe("main");
		expect(refs.branches.map((b) => b.name)).toContain("feat/search");
		expect(refs.tags.map((t) => t.name)).toContain("v1.0.0");

		const tree = await repo.tree({});
		expect(tree.map((e) => e.name).sort()).toEqual(["README.md", "src"]);

		const file = await repo.file({ ref: "HEAD", path: "src/index.ts" });
		expect(file.file.contents).toContain('version = "1.1.0"');

		const commits = await repo.commits();
		expect(commits.items.length).toBe(2);
		const latest = commits.items[0]!;
		const diff = await repo.commitDiff(latest.hash);
		expect(diff.stats.filesChanged).toBe(3);

		const branchCompare = await repo.compareBranches("main", "feat/search");
		expect(branchCompare.commits.length).toBe(1);
		expect(branchCompare.files.map((f) => f.path)).toEqual([
			"src/helper.ts",
		]);

		const diffHtml = renderToStaticMarkup(
			<div>
				{diff.files.map((item) => (
					<ArtifactFileDiffCard key={item.path} file={item} />
				))}
				<TextPairDiff oldText={"hello\n"} newText={"hello\nworld\n"} />
			</div>,
		);
		expect(diffHtml).toContain("README.md");
		expect(diffHtml).toContain("src/index.ts");
		expect(diffHtml).toContain("src/helper.ts");
		expect(diffHtml).toContain("git-diff-add");
		expect(diffHtml).toContain("git-diff-del");
		expect(diffHtml).toContain("world");
	});

	test("renders Git views inside ArtifactsProvider with mock transport without errors", () => {
		const transport = makeMockTransport();
		const fakeGitApi = createGitApiClient(
			"http://localhost",
			(async () =>
				new Response(JSON.stringify({}), {
					status: 200,
				})) as unknown as typeof fetch,
		);

		const wrap = (url: string, node: React.ReactNode) =>
			renderToStaticMarkup(
				<RouterProvider initialUrl={url}>
					<GitProvider
						sessionKey={jane.id}
						artifactsConfig={{ transport }}
						gitApi={fakeGitApi}
					>
						{node}
					</GitProvider>
				</RouterProvider>,
			);

		const reposHtml = wrap("/repos", <ReposPage me={jane} />);
		expect(reposHtml).toContain("Repositories");
		expect(reposHtml).toContain("New repository");

		const codeHtml = wrap(
			"/repos/web",
			<CodeBrowser repo="web" me={jane} defaultBranch="main" />,
		);
		expect(codeHtml).toContain("Select branch or tag");
		expect(codeHtml).toContain("web");

		const fileHtml = wrap(
			"/repos/web?file=README.md&view=blame",
			<CodeBrowser
				repo="web"
				me={jane}
				filePath="README.md"
				blameMode
				defaultBranch="main"
			/>,
		);
		expect(fileHtml).toContain("README.md");

		const commitsHtml = wrap(
			"/repos/web/commits",
			<CommitsHistory repo="web" me={jane} defaultBranch="main" />,
		);
		expect(commitsHtml).toContain("Filter commits by ref");
		expect(commitsHtml).toContain("All authors");
		expect(commitsHtml).toContain("Index commits");

		const commitDetailHtml = wrap(
			`/repos/web/commits/${SHA}`,
			<CommitDetailView repo="web" sha={SHA} />,
		);
		expect(commitDetailHtml).toContain("Loading commit");

		const pullsHtml = wrap(
			"/repos/web/pulls",
			<PullsPage repo="web" me={jane} search={new URLSearchParams()} />,
		);
		expect(pullsHtml).toContain("Pull requests");
		expect(pullsHtml).toContain("New pull request");

		const prDetailHtml = wrap(
			"/repos/web/pulls/1",
			<PrDetailView
				repo="web"
				number={1}
				me={jane}
				isMaintainer
				onOverviewChange={() => {}}
			/>,
		);
		expect(prDetailHtml).toContain("Loading pull request");

		const settingsHtml = wrap(
			"/repos/web/settings",
			<SettingsPage repo="web" me={jane} />,
		);
		expect(settingsHtml).toContain("Settings");
	});
});
