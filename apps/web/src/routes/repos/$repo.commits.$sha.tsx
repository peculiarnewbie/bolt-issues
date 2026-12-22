import { createFileRoute, Link } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import { Button, Card, Notice, Spinner } from "@bolt-issues/ui";
import { Icon } from "../../components/chrome";
import {
	FileDiffPanel,
	type LoadedFileSides,
} from "../../components/git/file-diff";
import {
	commitBody,
	commitSubject,
	formatFullDate,
	formatRelativeTime,
	shortSha,
} from "../../components/git/format";
import { useRepoContext } from "../../components/git/repo-context";
import {
	detailOf,
	gitApi,
	type ChangedFile,
	type RepoCommitDetail,
} from "../../git-api";

export const Route = createFileRoute("/repos/$repo/commits/$sha")({
	component: RepoCommitDetailPage,
});

function RepoCommitDetailPage() {
	const ctx = useRepoContext();
	const params = Route.useParams();
	const sha = () => params().sha;

	const [detail, setDetail] = createSignal<RepoCommitDetail | null>(null);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);
	const [split, setSplit] = createSignal(false);
	const [copied, setCopied] = createSignal(false);

	let seq = 0;

	createEffect(
		() => ({ repo: ctx.repo(), sha: sha() }),
		({ repo, sha: targetSha }) => {
			const current = ++seq;
			setLoading(true);
			setError(null);
			void gitApi
				.getRepoCommit(repo, targetSha)
				.then(({ data, error: err }) => {
					if (current !== seq) return;
					if (data) setDetail(data);
					else {
						setDetail(null);
						setError(detailOf(err));
					}
				})
				.catch((cause) => {
					if (current !== seq) return;
					setDetail(null);
					setError(
						cause instanceof Error ? cause.message : String(cause),
					);
				})
				.finally(() => {
					if (current === seq) setLoading(false);
				});
		},
	);

	const loadFileSides = async (
		file: ChangedFile,
		commitHash: string,
		parentHash: string | null,
	): Promise<LoadedFileSides> => {
		const repo = ctx.repo();
		const [oldRes, newRes] = await Promise.all([
			file.status !== "added" && parentHash
				? gitApi.getRepoFile(repo, { path: file.path, ref: parentHash })
				: Promise.resolve(null),
			file.status !== "deleted"
				? gitApi.getRepoFile(repo, { path: file.path, ref: commitHash })
				: Promise.resolve(null),
		]);
		if (oldRes && !oldRes.data && oldRes.status !== 404) {
			return { ok: false, error: detailOf(oldRes.error) };
		}
		if (newRes && !newRes.data && newRes.status !== 404) {
			return { ok: false, error: detailOf(newRes.error) };
		}
		return {
			ok: true,
			file: {
				path: file.path,
				oldText: oldRes?.data?.text ?? null,
				newText: newRes?.data?.text ?? null,
				binary: !!(oldRes?.data?.binary || newRes?.data?.binary),
				tooLarge: !!(oldRes?.data?.tooLarge || newRes?.data?.tooLarge),
			},
		};
	};

	const copySha = async (hash: string) => {
		try {
			await navigator.clipboard.writeText(hash);
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		} catch {
			// Ignore clipboard failures.
		}
	};

	return (
		<div class="page-body">
			<div class="git-column">
				<div class="spread">
					<Link
						to="/repos/$repo/commits"
						params={{ repo: ctx.repo() }}
						class="text-link muted"
					>
						← Back to commits
					</Link>
					<Link
						to="/repos/$repo"
						params={{ repo: ctx.repo() }}
						search={{ ref: sha() }}
						class="text-link muted"
					>
						Browse files at {shortSha(sha())} →
					</Link>
				</div>

				<Show when={loading()}>
					<Spinner label="Loading commit" />
				</Show>
				<Show when={error()}>
					{(msg) => <Notice error>{msg()}</Notice>}
				</Show>
				<Show when={detail()}>
					{(loaded) => {
						const c = () => loaded().commit;
						const body = () => commitBody(c().message);
						return (
							<>
								<Card
									title={commitSubject(c().message)}
									detail={
										<div class="inline">
											<span class="git-mono">
												{shortSha(c().hash)}
											</span>
											<Button
												size="small"
												variant="ghost"
												onClick={() =>
													void copySha(c().hash)
												}
											>
												<Icon
													name={
														copied()
															? "check"
															: "copy"
													}
												/>
												{copied()
													? "Copied"
													: "Copy SHA"}
											</Button>
										</div>
									}
								>
									<div class="stack">
										<Show when={body()}>
											<pre class="git-readme-body">
												{body()}
											</pre>
										</Show>
										<div class="flow">
											<span class="git-muted">
												<strong>
													{c().authorName}
												</strong>{" "}
												&lt;{c().authorEmail}&gt;
											</span>
											<span
												class="git-faint"
												title={formatFullDate(
													c().authoredAt,
												)}
											>
												·{" "}
												{formatRelativeTime(
													c().authoredAt,
												)}
											</span>
											<Show when={loaded().parent}>
												{(parent) => (
													<span class="git-faint">
														· parent{" "}
														<Link
															to="/repos/$repo/commits/$sha"
															params={{
																repo: ctx.repo(),
																sha: parent(),
															}}
															class="text-link git-mono"
														>
															{shortSha(parent())}
														</Link>
													</span>
												)}
											</Show>
										</div>
									</div>
								</Card>

								<Card
									title="Changed files"
									detail={
										<div class="inline">
											<span>
												{loaded().files.length}{" "}
												{loaded().files.length === 1
													? "file"
													: "files"}
												{loaded().truncated
													? " (truncated)"
													: ""}
											</span>
											<Button
												size="small"
												variant="ghost"
												onClick={() =>
													setSplit((v) => !v)
												}
											>
												{split() ? "Unified" : "Split"}
											</Button>
										</div>
									}
								>
									<Show
										when={loaded().files.length > 0}
										fallback={
											<p class="git-muted">
												No file changes recorded for
												this commit.
											</p>
										}
									>
										<div class="stack">
											<For each={loaded().files}>
												{(file, idx) => (
													<FileDiffPanel
														file={file}
														split={split()}
														initiallyOpen={
															idx() < 3
														}
														loadSides={() =>
															loadFileSides(
																file,
																c().hash,
																loaded().parent,
															)
														}
													/>
												)}
											</For>
										</div>
									</Show>
								</Card>
							</>
						);
					}}
				</Show>
			</div>
		</div>
	);
}
