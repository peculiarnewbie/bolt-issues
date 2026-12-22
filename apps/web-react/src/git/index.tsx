import { lazy, Suspense } from "react";
import {
	registerModuleExtension,
	type ModuleExtension,
	type ModuleRouteContext,
} from "../modules";
import { Spinner } from "../ui";
import type { GitRouteView } from "./views";

const REPO_NAME_RE = /^[a-z][a-z0-9-]{0,62}$/;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;
const PR_NUMBER_RE = /^[1-9][0-9]{0,6}$/;

const LazyGitView = lazy(() =>
	import("./views").then((mod) => ({ default: mod.GitView })),
);

function cleanSegments(pathname: string): string[] {
	const trimmed = pathname.replace(/\/+$/, "") || "/";
	if (trimmed === "/") return [];
	return trimmed.slice(1).split("/").map(decodeURIComponent);
}

function renderSuspended(view: GitRouteView, ctx: ModuleRouteContext) {
	return (
		<Suspense
			fallback={
				<main className="panel">
					<div className="page-body">
						<Spinner label="Loading repositories" />
					</div>
				</main>
			}
		>
			<LazyGitView view={view} me={ctx.me} search={ctx.search} />
		</Suspense>
	);
}

export const gitModuleExtension: ModuleExtension = {
	module: "git",
	navItems: [
		{
			id: "git-repos",
			module: "git",
			label: "Repositories",
			to: "/repos",
			icon: "repo",
			permission: "repos.read",
			match: (pathname) =>
				pathname === "/repos" || pathname.startsWith("/repos/"),
		},
	],
	routes: [
		{
			id: "git-repos-list",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				return parts.length === 1 && parts[0] === "repos" ? {} : null;
			},
			render: (ctx) => renderSuspended({ kind: "repos" }, ctx),
		},
		{
			id: "git-repo-code",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 2 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "")
				) {
					return { repo: parts[1]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended({ kind: "code", repo: ctx.params.repo! }, ctx),
		},
		{
			id: "git-repo-commits",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 3 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "") &&
					parts[2] === "commits"
				) {
					return { repo: parts[1]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended(
					{ kind: "commits", repo: ctx.params.repo! },
					ctx,
				),
		},
		{
			id: "git-repo-commit-detail",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 4 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "") &&
					parts[2] === "commits" &&
					COMMIT_SHA_RE.test(parts[3] ?? "")
				) {
					return { repo: parts[1]!, sha: parts[3]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended(
					{
						kind: "commit",
						repo: ctx.params.repo!,
						sha: ctx.params.sha!,
					},
					ctx,
				),
		},
		{
			id: "git-repo-pulls",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 3 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "") &&
					parts[2] === "pulls"
				) {
					return { repo: parts[1]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended({ kind: "pulls", repo: ctx.params.repo! }, ctx),
		},
		{
			id: "git-repo-pr-detail",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 4 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "") &&
					parts[2] === "pulls" &&
					PR_NUMBER_RE.test(parts[3] ?? "")
				) {
					return { repo: parts[1]!, number: parts[3]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended(
					{
						kind: "pull",
						repo: ctx.params.repo!,
						number: Number(ctx.params.number),
					},
					ctx,
				),
		},
		{
			id: "git-repo-settings",
			module: "git",
			match: (pathname) => {
				const parts = cleanSegments(pathname);
				if (
					parts.length === 3 &&
					parts[0] === "repos" &&
					REPO_NAME_RE.test(parts[1] ?? "") &&
					parts[2] === "settings"
				) {
					return { repo: parts[1]! };
				}
				return null;
			},
			render: (ctx) =>
				renderSuspended(
					{ kind: "settings", repo: ctx.params.repo! },
					ctx,
				),
		},
	],
};

export function registerGitModule(): void {
	registerModuleExtension(gitModuleExtension);
}
