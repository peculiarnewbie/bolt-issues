import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import {
	useCommit,
	useCommitDiff,
	useCommits,
	useRefs,
} from "@cloudflare/artifacts/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon, Time } from "../components/chrome";
import { useMutation } from "../hooks";
import { Link, useNavigate } from "../router";
import { Button, Card, Empty, Notice, Spinner, Tag } from "../ui";
import type { PathHistory, RepoAuthor, RepoCommitDetail } from "./api";
import { firstLine, restLines, shortSha } from "./diff";
import { ArtifactFileDiffCard, fileStatusTone } from "./diff-viewer";
import { useGitApi } from "./provider";
import { RepoLayout } from "./repo-layout";

function buildCommitsUrl(
	repo: string,
	options: {
		ref?: string | undefined;
		path?: string | undefined;
		kind?: "file" | "folder" | undefined;
		author?: string | undefined;
	},
): string {
	const params = new URLSearchParams();
	if (options.ref) params.set("ref", options.ref);
	if (options.path) {
		params.set("path", options.path);
		if (options.kind) params.set("kind", options.kind);
	}
	if (options.author) params.set("author", options.author);
	const qs = params.toString();
	return `/repos/${encodeURIComponent(repo)}/commits${qs ? `?${qs}` : ""}`;
}

export function CommitsPage(props: {
	repo: string;
	me: Me;
	search: URLSearchParams;
}) {
	const refParam = props.search.get("ref") ?? undefined;
	const pathParam = props.search.get("path") ?? "";
	const kindParam =
		props.search.get("kind") === "file"
			? "file"
			: props.search.get("kind") === "folder"
				? "folder"
				: undefined;
	const authorParam = props.search.get("author") ?? "";

	return (
		<RepoLayout repo={props.repo} tab="commits">
			{({ overview }) => (
				<CommitsHistory
					repo={props.repo}
					me={props.me}
					refParam={refParam}
					pathParam={pathParam}
					kindParam={kindParam}
					authorParam={authorParam}
					defaultBranch={overview?.defaultBranch}
				/>
			)}
		</RepoLayout>
	);
}

export function CommitsHistory(props: {
	repo: string;
	me: Me;
	refParam?: string | undefined;
	pathParam?: string | undefined;
	kindParam?: "file" | "folder" | undefined;
	authorParam?: string | undefined;
	defaultBranch?: string | undefined;
}) {
	const navigate = useNavigate();
	const gitApi = useGitApi();
	const indexMutation = useMutation();
	const canWrite = props.me.permissions.includes("repos.write");

	const [pathInput, setPathInput] = useState(props.pathParam ?? "");
	const [kindInput, setKindInput] = useState<"file" | "folder">(
		props.kindParam ?? "folder",
	);
	useEffect(() => {
		setPathInput(props.pathParam ?? "");
		setKindInput(props.kindParam ?? "folder");
	}, [props.pathParam, props.kindParam]);

	const filteredMode = Boolean(
		props.pathParam?.trim() || props.authorParam?.trim(),
	);

	// 1. Refs & default commit history via @cloudflare/artifacts/react
	const refs = useRefs({ repo: props.repo });
	const artifactsCommits = useCommits({
		repo: props.repo,
		...(props.refParam ? { ref: props.refParam } : {}),
		limit: 50,
		enabled: !filteredMode,
	});

	// 2. Indexed authors & filtered history via modules/git D1 commit index
	const [authors, setAuthors] = useState<RepoAuthor[]>([]);
	const [changes, setChanges] = useState<PathHistory | null>(null);
	const [changesLoading, setChangesLoading] = useState(false);
	const [changesError, setChangesError] = useState<string | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);

	const loadAuthors = useCallback(async () => {
		try {
			const { data } = await gitApi.listRepoAuthors(props.repo);
			if (data) setAuthors(data.authors);
		} catch {
			// Best-effort author dropdown.
		}
	}, [gitApi, props.repo]);

	useEffect(() => {
		void loadAuthors();
	}, [loadAuthors]);

	const loadFilteredChanges = useCallback(
		async (cursor?: string) => {
			if (!filteredMode) return;
			if (cursor) {
				setLoadingMore(true);
			} else {
				setChangesLoading(true);
				setChangesError(null);
			}
			try {
				const { data, error } = await gitApi.listRepoChanges(
					props.repo,
					{
						ref: props.refParam,
						path: props.pathParam?.trim() || undefined,
						kind: props.pathParam?.trim()
							? (props.kindParam ?? "folder")
							: undefined,
						authors: props.authorParam?.trim() || undefined,
						cursor,
						limit: 50,
					},
				);
				if (data) {
					setChanges((prev) =>
						cursor && prev
							? {
									state: data.state,
									items: [...prev.items, ...data.items],
									next: data.next,
								}
							: data,
					);
				} else {
					setChangesError(detailOf(error));
				}
			} catch {
				setChangesError("Could not search commit history.");
			} finally {
				setChangesLoading(false);
				setLoadingMore(false);
			}
		},
		[
			gitApi,
			props.repo,
			props.refParam,
			props.pathParam,
			props.kindParam,
			props.authorParam,
			filteredMode,
		],
	);

	useEffect(() => {
		if (filteredMode) {
			setChanges(null);
			void loadFilteredChanges();
		}
	}, [filteredMode, loadFilteredChanges]);

	function applyPathFilter(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		navigate(
			buildCommitsUrl(props.repo, {
				ref: props.refParam,
				path: pathInput.trim() || undefined,
				kind: pathInput.trim() ? kindInput : undefined,
				author: props.authorParam || undefined,
			}),
		);
	}

	function triggerIndex() {
		void indexMutation.run(
			{ repo: props.repo, limit: 100 },
			async (opts) => {
				saved(
					await gitApi.indexRepoCommits(
						props.repo,
						{ limit: 100 },
						opts,
					),
				);
				void loadAuthors();
				if (filteredMode) void loadFilteredChanges();
			},
		);
	}

	const resolvedDefault =
		refs.data?.defaultBranch ?? props.defaultBranch ?? "main";

	return (
		<div className="git-section">
			<div className="git-toolbar">
				<label className="inline">
					<Icon name="branch" />
					<select
						aria-label="Filter commits by ref"
						value={props.refParam ?? ""}
						onChange={(event) =>
							navigate(
								buildCommitsUrl(props.repo, {
									ref: event.currentTarget.value || undefined,
									path: props.pathParam || undefined,
									kind: props.kindParam,
									author: props.authorParam || undefined,
								}),
							)
						}
					>
						<option value="">{resolvedDefault} (default)</option>
						{refs.data?.branches.map((branch) => (
							<option
								key={`refs/heads/${branch.name}`}
								value={`refs/heads/${branch.name}`}
							>
								{branch.name}
							</option>
						))}
						{refs.data?.tags.map((tag) => (
							<option
								key={`refs/tags/${tag.name}`}
								value={`refs/tags/${tag.name}`}
							>
								tag: {tag.name}
							</option>
						))}
					</select>
				</label>

				<select
					aria-label="Filter by author"
					value={props.authorParam ?? ""}
					onChange={(event) =>
						navigate(
							buildCommitsUrl(props.repo, {
								ref: props.refParam,
								path: props.pathParam || undefined,
								kind: props.kindParam,
								author: event.currentTarget.value || undefined,
							}),
						)
					}
				>
					<option value="">All authors</option>
					{authors.map((author) => (
						<option key={author.email} value={author.email}>
							{author.name} ({author.commits})
						</option>
					))}
				</select>

				<form className="inline" onSubmit={applyPathFilter}>
					<input
						type="text"
						className="input"
						aria-label="Filter by path"
						placeholder="Filter by path (e.g. src/)"
						value={pathInput}
						onChange={(event) =>
							setPathInput(event.currentTarget.value)
						}
					/>
					<select
						aria-label="Path kind"
						value={kindInput}
						onChange={(event) =>
							setKindInput(
								event.currentTarget.value as "file" | "folder",
							)
						}
					>
						<option value="folder">Folder</option>
						<option value="file">File</option>
					</select>
					<Button type="submit" size="small">
						Filter
					</Button>
				</form>

				{filteredMode && (
					<Button
						size="small"
						variant="ghost"
						onClick={() =>
							navigate(
								buildCommitsUrl(props.repo, {
									ref: props.refParam,
								}),
							)
						}
					>
						Clear filters
					</Button>
				)}

				{canWrite && (
					<div style={{ marginInlineStart: "auto" }}>
						<Button
							size="small"
							variant="ghost"
							loading={indexMutation.pending}
							onClick={triggerIndex}
						>
							Index commits
						</Button>
					</div>
				)}
			</div>

			{indexMutation.error && (
				<Notice error>{indexMutation.error}</Notice>
			)}

			{filteredMode ? (
				<>
					{changes && changes.state !== "ready" && (
						<Notice tone="warning">
							<span className="spread">
								<span>
									Commit index state is{" "}
									<strong>{changes.state}</strong>. Index
									commits to search full path and author
									history.
								</span>
								{canWrite && (
									<Button
										size="small"
										loading={indexMutation.pending}
										onClick={triggerIndex}
									>
										Index commits
									</Button>
								)}
							</span>
						</Notice>
					)}
					{changesError ? (
						<Notice error>
							{changesError}{" "}
							<Button
								size="small"
								onClick={() => void loadFilteredChanges()}
							>
								Retry
							</Button>
						</Notice>
					) : changesLoading && !changes ? (
						<Spinner label="Searching commit history" />
					) : !changes || changes.items.length === 0 ? (
						<Empty title="No matching commits">
							No indexed commits matched the current path or
							author filter.
						</Empty>
					) : (
						<>
							<Card flush>
								<div className="git-list">
									{changes.items.map((item) => (
										<div
											key={item.commit.hash}
											className="git-row"
										>
											<div className="git-row-main">
												<Link
													className="git-row-title"
													to={`/repos/${encodeURIComponent(props.repo)}/commits/${item.commit.hash}`}
												>
													{firstLine(
														item.commit.message,
													)}
												</Link>
												<div className="git-row-meta">
													<span>
														{item.commit.authorName}
													</span>
													<Time
														at={
															item.commit
																.authoredAt
														}
													/>
													{item.status && (
														<Tag
															tone={fileStatusTone(
																item.status,
															)}
														>
															{item.status}
														</Tag>
													)}
													{item.stats && (
														<span>
															+{item.stats.added}{" "}
															~
															{
																item.stats
																	.modified
															}{" "}
															-
															{item.stats.deleted}{" "}
															files
														</span>
													)}
												</div>
											</div>
											<div className="git-row-end">
												<Link
													className="code text-link"
													to={`/repos/${encodeURIComponent(props.repo)}/commits/${item.commit.hash}`}
												>
													{shortSha(item.commit.hash)}
												</Link>
											</div>
										</div>
									))}
								</div>
							</Card>
							{changes.next && (
								<div className="inline">
									<Button
										loading={loadingMore}
										onClick={() =>
											void loadFilteredChanges(
												changes.next ?? undefined,
											)
										}
									>
										Load older commits
									</Button>
								</div>
							)}
						</>
					)}
				</>
			) : artifactsCommits.isLoading && !artifactsCommits.data ? (
				<Spinner label="Loading commits" />
			) : artifactsCommits.error && !artifactsCommits.data ? (
				<Notice error>
					{artifactsCommits.error.message}{" "}
					<Button size="small" onClick={artifactsCommits.refetch}>
						Retry
					</Button>
				</Notice>
			) : !artifactsCommits.data ||
			  artifactsCommits.data.items.length === 0 ? (
				<Empty title="No commits yet">
					Commits pushed to this branch will appear here.
				</Empty>
			) : (
				<>
					{artifactsCommits.error && (
						<Notice error>{artifactsCommits.error.message}</Notice>
					)}
					<Card flush>
						<div className="git-list">
							{artifactsCommits.data.items.map((commit) => (
								<div key={commit.hash} className="git-row">
									<div className="git-row-main">
										<Link
											className="git-row-title"
											to={`/repos/${encodeURIComponent(props.repo)}/commits/${commit.hash}`}
										>
											{firstLine(commit.message)}
										</Link>
										<div className="git-row-meta">
											<span>{commit.author.name}</span>
											<Time at={commit.authoredAt} />
										</div>
									</div>
									<div className="git-row-end">
										<Link
											className="code text-link"
											to={`/repos/${encodeURIComponent(props.repo)}/commits/${commit.hash}`}
										>
											{shortSha(commit.hash)}
										</Link>
									</div>
								</div>
							))}
						</div>
					</Card>
					{artifactsCommits.data.hasMore && (
						<div className="inline">
							<Button
								disabled={
									artifactsCommits.isFetching ||
									artifactsCommits.isPreviousData
								}
								loading={artifactsCommits.isFetching}
								onClick={artifactsCommits.loadOlder}
							>
								Load older commits
							</Button>
						</div>
					)}
				</>
			)}
		</div>
	);
}

export function CommitDetailPage(props: { repo: string; sha: string }) {
	return (
		<RepoLayout
			repo={props.repo}
			tab="commits"
			subTitle={shortSha(props.sha)}
		>
			{() => <CommitDetailView repo={props.repo} sha={props.sha} />}
		</RepoLayout>
	);
}

export function CommitDetailView(props: { repo: string; sha: string }) {
	const gitApi = useGitApi();

	// Powered directly by @cloudflare/artifacts/react hooks
	const commitQuery = useCommit({ repo: props.repo, hash: props.sha });
	const diffQuery = useCommitDiff({ repo: props.repo, hash: props.sha });

	// Fallback metadata from modules/git if the Artifacts diff hook errors
	const [fallbackDetail, setFallbackDetail] =
		useState<RepoCommitDetail | null>(null);
	useEffect(() => {
		if (!diffQuery.error) return;
		let active = true;
		void gitApi.getRepoCommit(props.repo, props.sha).then(({ data }) => {
			if (active && data) setFallbackDetail(data);
		});
		return () => {
			active = false;
		};
	}, [gitApi, props.repo, props.sha, diffQuery.error]);

	if (
		commitQuery.isLoading &&
		diffQuery.isLoading &&
		!commitQuery.data &&
		!diffQuery.data
	) {
		return <Spinner label="Loading commit" />;
	}

	const commit = diffQuery.data?.commit ?? commitQuery.data;
	if (!commit && !fallbackDetail) {
		const message =
			diffQuery.error?.message ??
			commitQuery.error?.message ??
			"Commit not found.";
		return (
			<Notice error>
				{message}{" "}
				<Button
					size="small"
					onClick={() => {
						commitQuery.refetch();
						diffQuery.refetch();
					}}
				>
					Retry
				</Button>
			</Notice>
		);
	}

	const subject = commit
		? firstLine(commit.message)
		: firstLine(fallbackDetail!.commit.message);
	const body = commit
		? restLines(commit.message)
		: restLines(fallbackDetail!.commit.message);
	const authorName = commit
		? commit.author.name
		: fallbackDetail!.commit.authorName;
	const authorEmail = commit
		? commit.author.email
		: fallbackDetail!.commit.authorEmail;
	const authoredAt = commit
		? commit.authoredAt
		: fallbackDetail!.commit.authoredAt;
	const parents = commit
		? commit.parents
		: fallbackDetail?.parent
			? [fallbackDetail.parent]
			: [];

	const diff = diffQuery.data;

	return (
		<div className="git-section">
			<Card
				title={subject}
				detail={
					<Link
						className="ui-button ui-button-small ui-button-ghost"
						to={`/repos/${encodeURIComponent(props.repo)}?ref=${encodeURIComponent(props.sha)}`}
					>
						<Icon name="code" />
						Browse files
					</Link>
				}
			>
				<div className="stack">
					{body && <div className="git-commit-body">{body}</div>}
					<div className="git-row-meta">
						<strong>{authorName}</strong>
						<span>&lt;{authorEmail}&gt;</span>
						<Time at={authoredAt} />
						<span className="code">{props.sha}</span>
						{parents.length > 0 && (
							<span className="inline">
								<span>Parents:</span>
								{parents.map((parentSha) => (
									<Link
										key={parentSha}
										className="code text-link"
										to={`/repos/${encodeURIComponent(props.repo)}/commits/${parentSha}`}
									>
										{shortSha(parentSha)}
									</Link>
								))}
							</span>
						)}
					</div>
				</div>
			</Card>

			{diff?.parentMissing && (
				<Notice tone="warning">
					This commit’s parent is not stored in this shallow
					repository; files are shown against an empty tree.
				</Notice>
			)}

			{diffQuery.isLoading && !diff ? (
				<Spinner label="Computing commit diff" />
			) : diff ? (
				<>
					<div className="spread">
						<span className="muted">
							{diff.stats.filesChanged}{" "}
							{diff.stats.filesChanged === 1 ? "file" : "files"}{" "}
							changed
							{diff.truncated &&
								` (${diff.omittedFiles} more omitted)`}
						</span>
						<span className="inline">
							<span className="git-stat-add">
								+{diff.stats.additions}
							</span>
							<span className="git-stat-del">
								-{diff.stats.deletions}
							</span>
						</span>
					</div>

					{diff.files.length === 0 ? (
						<Notice>No file changes in this commit.</Notice>
					) : (
						diff.files.map((file) => (
							<ArtifactFileDiffCard
								key={file.path}
								file={file}
								headerAction={
									file.status !== "deleted" && (
										<Link
											className="ui-button ui-button-small ui-button-ghost"
											to={`/repos/${encodeURIComponent(props.repo)}?ref=${encodeURIComponent(props.sha)}&file=${encodeURIComponent(file.path)}`}
										>
											View file
										</Link>
									)
								}
							/>
						))
					)}
				</>
			) : fallbackDetail ? (
				<Card
					flush
					title={`Changed files (${fallbackDetail.files.length})`}
				>
					<div className="git-list">
						{fallbackDetail.files.map((file) => (
							<div key={file.path} className="git-row">
								<span className="inline">
									<Tag tone={fileStatusTone(file.status)}>
										{file.status}
									</Tag>
									<span className="code">{file.path}</span>
								</span>
							</div>
						))}
					</div>
				</Card>
			) : null}
		</div>
	);
}
