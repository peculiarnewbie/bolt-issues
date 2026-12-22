import type { ArtifactTreeEntry } from "@cloudflare/artifacts";
import {
	handleArtifacts,
	type ArtifactCommitWire,
	type ArtifactsBindingCreateResult,
	type ArtifactsBindingRepoInfo,
	type ArtifactsWorkerBinding,
	type ArtifactsWorkerRepo,
	type CreatedTokenSecret,
} from "@cloudflare/artifacts/server";
import { Problem } from "@bolt-issues/core";
import type { ListRefs } from "./refs";

export type {
	ArtifactCommitWire,
	ArtifactsBindingCreateResult,
	ArtifactsBindingRepoInfo,
	ArtifactTreeEntry,
	ArtifactsWorkerBinding,
	ArtifactsWorkerRepo,
};

/** Default namespace exposed on `/api/artifacts/namespaces/<ns>/...`. */
export const DEFAULT_ARTIFACTS_NAMESPACE = "default";
export const ARTIFACTS_BASE_PATH = "/api/artifacts";

/** Extracts the secret from either `plaintext` or `token` on Artifacts token responses. */
export function tokenSecret(secret: CreatedTokenSecret): string {
	return secret.plaintext ?? secret.token ?? "";
}

/** Extracts the error code from an Artifacts binding error. */
export function artifactsErrorCode(error: unknown): string | null {
	if (!(error instanceof Error)) return null;
	if ("code" in error && typeof error.code === "string") return error.code;
	if (!error.message.startsWith("ArtifactsError:")) return null;
	if (/\bnot found\b/i.test(error.message)) return "NOT_FOUND";
	if (/\balready exists\b/i.test(error.message)) return "ALREADY_EXISTS";
	return null;
}

/** Opens a disposable Artifacts repo handle for the duration of `read`. */
export async function withRepo<A>(
	binding: ArtifactsWorkerBinding,
	name: string,
	read: (repo: ArtifactsWorkerRepo) => Promise<A>,
): Promise<A> {
	const repo = await binding.get(name);
	try {
		return await read(repo);
	} finally {
		repo[Symbol.dispose]?.();
	}
}

/** Returns the tip SHA of `branch` (default `"main"`), or `null` if empty or missing. */
export async function branchTip(
	binding: ArtifactsWorkerBinding,
	name: string,
	branch = "main",
): Promise<string | null> {
	try {
		return await withRepo(binding, name, async (repo) => {
			const [commit] = await repo.log({ ref: branch, limit: 1 });
			return commit?.hash ?? null;
		});
	} catch (error) {
		if (artifactsErrorCode(error) === "NOT_FOUND") return null;
		throw new Problem(
			409,
			`Could not read repository ${name} from Artifacts; try again.`,
		);
	}
}

/** Reads branches, tags and real default branch via `listRefs()` or git `info/refs`. */
export async function readRepoRefs(
	binding: ArtifactsWorkerBinding,
	name: string,
	listRefs?: ListRefs,
): Promise<{
	defaultBranch: string | null;
	branches: { name: string; hash: string }[];
	tags: { name: string; hash: string }[];
	all: Map<string, string>;
}> {
	return withRepo(binding, name, async (repo) => {
		const all = new Map<string, string>();
		let defaultBranch: string | null = null;
		if (repo.listRefs) {
			let cursor: string | undefined;
			for (;;) {
				const page = await repo.listRefs({
					limit: 500,
					...(cursor !== undefined && { cursor }),
				});
				if (page.head?.target) {
					defaultBranch = page.head.target.replace(
						/^refs\/heads\//,
						"",
					);
				}
				for (const item of page.refs) {
					all.set(item.name, item.hash);
				}
				if (!page.cursor) break;
				cursor = page.cursor;
			}
		} else if (listRefs) {
			const info = await repo.info();
			if (info.remote) {
				const token = await repo.createToken("read", 60);
				try {
					const advertised = await listRefs(
						info.remote,
						tokenSecret(token),
					);
					for (const [ref, hash] of advertised) all.set(ref, hash);
				} finally {
					await repo.revokeToken(token.id).catch(() => {});
				}
			}
			defaultBranch = info.defaultBranch ?? null;
		} else {
			const info = await repo.info();
			defaultBranch = info.defaultBranch ?? null;
			const [head] = await repo.log({
				ref: info.defaultBranch ?? "main",
				limit: 1,
			});
			if (head && defaultBranch) {
				all.set(`refs/heads/${defaultBranch}`, head.hash);
			}
		}
		const branches: { name: string; hash: string }[] = [];
		const tags: { name: string; hash: string }[] = [];
		for (const [ref, hash] of all) {
			if (ref.startsWith("refs/heads/")) {
				branches.push({
					name: ref.slice("refs/heads/".length),
					hash,
				});
			} else if (ref.startsWith("refs/tags/")) {
				tags.push({ name: ref.slice("refs/tags/".length), hash });
			}
		}
		branches.sort((a, b) => a.name.localeCompare(b.name));
		tags.sort((a, b) => a.name.localeCompare(b.name));
		if (!defaultBranch && branches.length > 0) {
			defaultBranch =
				branches.find((b) => b.name === "main")?.name ??
				branches[0]!.name;
		}
		return { defaultBranch, branches, tags, all };
	});
}

/**
 * Serves read-only `@cloudflare/artifacts/server` requests at `/api/artifacts/*`
 * for both `_default` and `default` namespaces. Callers MUST authenticate and
 * check `repos.read` before calling this function.
 */
export function handleGitArtifacts(
	request: Request,
	binding: ArtifactsWorkerBinding,
	namespace = DEFAULT_ARTIFACTS_NAMESPACE,
): Promise<Response> {
	return handleArtifacts(request, {
		binding,
		bindings: { [namespace]: binding },
		basePath: ARTIFACTS_BASE_PATH,
	});
}
