import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import type { ArtifactTreeEntry } from "@cloudflare/artifacts";
import { useFile, useRefs, useTree } from "@cloudflare/artifacts/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon, Time } from "../components/chrome";
import { useMutation } from "../hooks";
import { Link, useNavigate } from "../router";
import { Button, Card, Empty, Notice, Spinner, Tag } from "../ui";
import type { Blame, CommitSummary, LastChanges } from "./api";
import { firstLine, formatBytes, shortSha, splitLines } from "./diff";
import { useGitApi } from "./provider";
import { RepoLayout } from "./repo-layout";

function buildCodeUrl(
	repo: string,
	options: {
		ref?: string | undefined;
		path?: string | undefined;
		file?: string | undefined;
		blame?: boolean | undefined;
	},
): string {
	const params = new URLSearchParams();
	if (options.ref) params.set("ref", options.ref);
	if (options.file) {
		params.set("file", options.file);
		if (options.blame) params.set("view", "blame");
	} else if (options.path) {
		params.set("path", options.path);
	}
	const qs = params.toString();
	return `/repos/${encodeURIComponent(repo)}${qs ? `?${qs}` : ""}`;
}

function refForApi(ref: string | undefined): string | undefined {
	if (!ref) return undefined;
	if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
	if (ref.startsWith("refs/tags/")) return ref.slice("refs/tags/".length);
	return ref;
}

export function CodePage(props: {
	repo: string;
	me: Me;
	search: URLSearchParams;
}) {
	const refParam = props.search.get("ref") ?? undefined;
	const dirParam = props.search.get("path") ?? "";
	const fileParam = props.search.get("file") ?? undefined;
	const blameMode = props.search.get("view") === "blame" && !!fileParam;

	return (
		<RepoLayout repo={props.repo} tab="code">
			{({ overview }) =>
				// Artifacts answers an error for a branch without commits.
				overview && !overview.mainCommit && !refParam ? (
					<EmptyRepository />
				) : (
					<CodeBrowser
						repo={props.repo}
						me={props.me}
						refParam={refParam}
						dirPath={dirParam}
						filePath={fileParam}
						blameMode={blameMode}
						defaultBranch={overview?.defaultBranch}
					/>
				)
			}
		</RepoLayout>
	);
}

const EmptyRepository = () => (
	<Empty title="This repository is empty">
		<p>
			Push the first commits to the clone address above. Git asks for a
			password: use an{" "}
			<Link className="text-link" to="/tokens">
				access token
			</Link>{" "}
			with repos.write.
		</p>
	</Empty>
);

export function CodeBrowser(props: {
	repo: string;
	me: Me;
	refParam?: string | undefined;
	dirPath?: string | undefined;
	filePath?: string | undefined;
	blameMode?: boolean | undefined;
	defaultBranch?: string | undefined;
}) {
	const navigate = useNavigate();
	const gitApi = useGitApi();
	const indexMutation = useMutation();
	const canWrite = props.me.permissions.includes("repos.write");

	const dirPath = props.dirPath ?? "";
	const filePath = props.filePath;
	const viewingFile = Boolean(filePath);
	const blameMode = Boolean(props.blameMode && viewingFile);
	const apiRef = refForApi(props.refParam);

	// 1. Refs via @cloudflare/artifacts/react
	const refs = useRefs({ repo: props.repo });

	// 2. Directory listing via @cloudflare/artifacts/react
	const tree = useTree({
		repo: props.repo,
		ref: props.refParam,
		path: dirPath || undefined,
		enabled: !viewingFile,
	});

	// 3. File contents via @cloudflare/artifacts/react
	const file = useFile({
		repo: props.repo,
		ref: props.refParam || "HEAD",
		path: filePath,
		enabled: viewingFile,
	});

	// Enrich directory with D1 last-changes
	const [lastChanges, setLastChanges] = useState<LastChanges | null>(null);
	const loadLastChanges = useCallback(async () => {
		if (viewingFile) return;
		try {
			const { data } = await gitApi.getRepoLastChanges(props.repo, {
				ref: apiRef,
				path: dirPath || undefined,
			});
			if (data) setLastChanges(data);
		} catch {
			// Best-effort enrichment; directory entries still render immediately.
		}
	}, [gitApi, props.repo, apiRef, dirPath, viewingFile]);

	useEffect(() => {
		setLastChanges(null);
		if (!viewingFile) void loadLastChanges();
	}, [viewingFile, loadLastChanges]);

	// Blame data when blame view is toggled on a file
	const [blame, setBlame] = useState<Blame | null>(null);
	const [blameLoading, setBlameLoading] = useState(false);
	const [blameError, setBlameError] = useState<string | null>(null);

	const loadBlame = useCallback(async () => {
		if (!filePath || !blameMode) return;
		setBlameLoading(true);
		setBlameError(null);
		try {
			const { data, error } = await gitApi.getRepoBlame(props.repo, {
				path: filePath,
				ref: apiRef,
			});
			if (data) {
				setBlame(data);
			} else {
				setBlameError(detailOf(error));
			}
		} catch {
			setBlameError("Could not load blame for this file.");
		} finally {
			setBlameLoading(false);
		}
	}, [gitApi, props.repo, filePath, apiRef, blameMode]);

	useEffect(() => {
		setBlame(null);
		setBlameError(null);
		if (blameMode && filePath) void loadBlame();
	}, [blameMode, filePath, loadBlame]);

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
				if (blameMode) {
					void loadBlame();
				} else {
					void loadLastChanges();
				}
			},
		);
	}

	const lastChangeByName = useMemo(() => {
		const map = new Map<string, CommitSummary>();
		for (const item of lastChanges?.changes ?? []) {
			map.set(item.name, item.commit);
		}
		return map;
	}, [lastChanges]);

	const sortedEntries = useMemo(() => {
		const list = [...(tree.data ?? [])];
		list.sort((a, b) => {
			const aDir = a.type === "tree" ? 0 : 1;
			const bDir = b.type === "tree" ? 0 : 1;
			if (aDir !== bDir) return aDir - bDir;
			return a.name.localeCompare(b.name);
		});
		return list;
	}, [tree.data]);

	const activePath = filePath ?? dirPath;
	const pathParts = activePath ? activePath.split("/").filter(Boolean) : [];
	const resolvedDefault =
		refs.data?.defaultBranch ?? props.defaultBranch ?? "main";

	const selectedRefValue = props.refParam ?? "";

	return (
		<div className="git-section">
			<div className="git-toolbar">
				<label className="inline">
					<Icon name="branch" />
					<select
						aria-label="Select branch or tag"
						value={selectedRefValue}
						onChange={(event) => {
							const nextRef =
								event.currentTarget.value || undefined;
							navigate(
								buildCodeUrl(props.repo, {
									ref: nextRef,
									path: viewingFile
										? undefined
										: dirPath || undefined,
									file: filePath,
									blame: blameMode,
								}),
							);
						}}
					>
						<option value="">{resolvedDefault} (default)</option>
						{refs.data?.branches &&
							refs.data.branches.length > 0 && (
								<optgroup label="Branches">
									{refs.data.branches.map((branch) => {
										const fullRef = `refs/heads/${branch.name}`;
										return (
											<option
												key={fullRef}
												value={fullRef}
											>
												{branch.name}
											</option>
										);
									})}
								</optgroup>
							)}
						{refs.data?.tags && refs.data.tags.length > 0 && (
							<optgroup label="Tags">
								{refs.data.tags.map((tag) => {
									const fullRef = `refs/tags/${tag.name}`;
									return (
										<option key={fullRef} value={fullRef}>
											{tag.name}
										</option>
									);
								})}
							</optgroup>
						)}
						{selectedRefValue &&
							!refs.data?.branches.some(
								(b) =>
									`refs/heads/${b.name}` === selectedRefValue,
							) &&
							!refs.data?.tags.some(
								(t) =>
									`refs/tags/${t.name}` === selectedRefValue,
							) && (
								<option value={selectedRefValue}>
									{shortSha(selectedRefValue)}
								</option>
							)}
					</select>
				</label>

				<nav className="git-breadcrumbs" aria-label="Path breadcrumbs">
					<Link
						to={buildCodeUrl(props.repo, { ref: props.refParam })}
					>
						<strong>{props.repo}</strong>
					</Link>
					{pathParts.map((part, idx) => {
						const segmentPath = pathParts
							.slice(0, idx + 1)
							.join("/");
						const isLast = idx === pathParts.length - 1;
						return (
							<span key={segmentPath} className="inline">
								<span className="slash">/</span>
								{isLast ? (
									<span>{part}</span>
								) : (
									<Link
										to={buildCodeUrl(props.repo, {
											ref: props.refParam,
											path: segmentPath,
										})}
									>
										{part}
									</Link>
								)}
							</span>
						);
					})}
				</nav>

				<div style={{ marginInlineStart: "auto" }} className="inline">
					{activePath && (
						<Link
							className="ui-button ui-button-small ui-button-ghost"
							to={`/repos/${encodeURIComponent(props.repo)}/commits?path=${encodeURIComponent(activePath)}&kind=${viewingFile ? "file" : "folder"}${props.refParam ? `&ref=${encodeURIComponent(apiRef ?? "")}` : ""}`}
						>
							<Icon name="commit" />
							History
						</Link>
					)}
				</div>
			</div>

			{viewingFile && filePath ? (
				<FileViewer
					repo={props.repo}
					filePath={filePath}
					refParam={props.refParam}
					blameMode={blameMode}
					file={file}
					blame={blame}
					blameLoading={blameLoading}
					blameError={blameError}
					canWrite={canWrite}
					indexing={indexMutation.pending}
					indexError={indexMutation.error}
					onToggleBlame={() =>
						navigate(
							buildCodeUrl(props.repo, {
								ref: props.refParam,
								file: filePath,
								blame: !blameMode,
							}),
						)
					}
					onIndex={triggerIndex}
				/>
			) : (
				<TreeViewer
					repo={props.repo}
					dirPath={dirPath}
					refParam={props.refParam}
					entries={sortedEntries}
					isLoading={tree.isLoading}
					error={tree.error?.message ?? null}
					lastChanges={lastChanges}
					lastChangeByName={lastChangeByName}
					canWrite={canWrite}
					indexing={indexMutation.pending}
					indexError={indexMutation.error}
					onRetry={tree.refetch}
					onIndex={triggerIndex}
				/>
			)}
		</div>
	);
}

function TreeViewer(props: {
	repo: string;
	dirPath: string;
	refParam?: string | undefined;
	entries: readonly ArtifactTreeEntry[];
	isLoading: boolean;
	error: string | null;
	lastChanges: LastChanges | null;
	lastChangeByName: Map<string, CommitSummary>;
	canWrite: boolean;
	indexing: boolean;
	indexError: string;
	onRetry: () => void;
	onIndex: () => void;
}) {
	const parentPath = props.dirPath.includes("/")
		? props.dirPath.slice(0, props.dirPath.lastIndexOf("/"))
		: "";

	if (props.isLoading && props.entries.length === 0) {
		return <Spinner label="Loading files" />;
	}

	if (props.error) {
		return (
			<Notice error>
				{props.error}{" "}
				<Button size="small" onClick={props.onRetry}>
					Retry
				</Button>
			</Notice>
		);
	}

	if (props.entries.length === 0 && !props.dirPath) {
		return <EmptyRepository />;
	}

	return (
		<div className="stack">
			{props.lastChanges && props.lastChanges.state !== "ready" && (
				<Notice tone="warning">
					<span className="spread">
						<span>
							Commit index is {props.lastChanges.state}; some
							last-change annotations may be incomplete.
						</span>
						{props.canWrite && (
							<Button
								size="small"
								loading={props.indexing}
								onClick={props.onIndex}
							>
								Index commits
							</Button>
						)}
					</span>
				</Notice>
			)}
			{props.indexError && <Notice error>{props.indexError}</Notice>}
			<Card flush>
				<div className="table-scroll">
					<table className="git-tree" aria-label="Repository files">
						<thead>
							<tr>
								<th>Name</th>
								<th>Last commit</th>
								<th className="git-tree-time">Updated</th>
							</tr>
						</thead>
						<tbody>
							{props.dirPath && (
								<tr>
									<td colSpan={3}>
										<Link
											className="git-tree-name"
											to={buildCodeUrl(props.repo, {
												ref: props.refParam,
												path: parentPath || undefined,
											})}
										>
											<Icon name="folder" />
											..
										</Link>
									</td>
								</tr>
							)}
							{props.entries.map((entry) => {
								const nextPath = props.dirPath
									? `${props.dirPath}/${entry.name}`
									: entry.name;
								const isDir = entry.type === "tree";
								const last = props.lastChangeByName.get(
									entry.name,
								);
								return (
									<tr key={`${entry.type}:${entry.name}`}>
										<td>
											<Link
												className="git-tree-name"
												to={buildCodeUrl(props.repo, {
													ref: props.refParam,
													...(isDir
														? { path: nextPath }
														: { file: nextPath }),
												})}
											>
												<Icon
													name={
														isDir
															? "folder"
															: "file"
													}
												/>
												<span>{entry.name}</span>
												{entry.type === "symlink" && (
													<Tag>symlink</Tag>
												)}
												{entry.type === "gitlink" && (
													<Tag>submodule</Tag>
												)}
											</Link>
										</td>
										<td className="git-tree-msg truncate">
											{last ? (
												<Link
													className="text-link"
													to={`/repos/${encodeURIComponent(props.repo)}/commits/${last.hash}`}
												>
													{firstLine(last.message)}
												</Link>
											) : (
												<span className="quiet">—</span>
											)}
										</td>
										<td className="git-tree-time">
											{last ? (
												<Time at={last.authoredAt} />
											) : (
												"—"
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			</Card>
		</div>
	);
}

function FileViewer(props: {
	repo: string;
	filePath: string;
	refParam?: string | undefined;
	blameMode: boolean;
	file: ReturnType<typeof useFile>;
	blame: Blame | null;
	blameLoading: boolean;
	blameError: string | null;
	canWrite: boolean;
	indexing: boolean;
	indexError: string;
	onToggleBlame: () => void;
	onIndex: () => void;
}) {
	const [copied, setCopied] = useState(false);

	const lines = useMemo(() => {
		const contents = props.file.data?.file.contents;
		if (contents === undefined || props.file.data?.isBinary) return [];
		return splitLines(contents);
	}, [props.file.data]);

	// Build 1-based line -> blame metadata map when blame mode is active.
	const blameByLine = useMemo(() => {
		if (!props.blame) return null;
		const commitByHash = new Map<string, CommitSummary>();
		for (const commit of props.blame.commits) {
			commitByHash.set(commit.hash, commit);
		}
		const lineInfo = new Map<
			number,
			{
				commit: CommitSummary | undefined;
				sha: string;
				isStart: boolean;
				band: number;
			}
		>();
		props.blame.ranges.forEach((range, idx) => {
			const commit = commitByHash.get(range.commit);
			for (let offset = 0; offset < range.count; offset++) {
				lineInfo.set(range.start + offset, {
					commit,
					sha: range.commit,
					isStart: offset === 0,
					band: idx % 2,
				});
			}
		});
		return lineInfo;
	}, [props.blame]);

	function copyContents() {
		const contents = props.file.data?.file.contents;
		if (contents === undefined || typeof navigator === "undefined") return;
		void navigator.clipboard?.writeText(contents).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		});
	}

	if (props.file.isLoading && !props.file.data) {
		return <Spinner label="Loading file" />;
	}

	if (props.file.error) {
		const isDir = props.file.error._tag === "ArtifactsIsDirectoryError";
		const tooLarge = props.file.error.status === 413;
		if (isDir) {
			return (
				<Notice>
					<span className="inline">
						<span>
							<span className="code">{props.filePath}</span> is a
							directory.
						</span>
						<Link
							className="ui-button ui-button-small"
							to={buildCodeUrl(props.repo, {
								ref: props.refParam,
								path: props.filePath,
							})}
						>
							Open directory
						</Link>
					</span>
				</Notice>
			);
		}
		return (
			<Notice error={!tooLarge} tone={tooLarge ? "warning" : undefined}>
				{tooLarge
					? "This file is too large to preview in the browser."
					: props.file.error.message}{" "}
				{!tooLarge && (
					<Button size="small" onClick={props.file.refetch}>
						Retry
					</Button>
				)}
			</Notice>
		);
	}

	const data = props.file.data;
	if (!data) return null;

	return (
		<div className="stack">
			{props.blameMode && props.blameError && (
				<Notice error>{props.blameError}</Notice>
			)}
			{props.blameMode &&
				props.blame &&
				props.blame.state !== "ready" && (
					<Notice tone="warning">
						<span className="spread">
							<span>
								Blame is {props.blame.state}; index commits for
								complete line attribution.
							</span>
							{props.canWrite && (
								<Button
									size="small"
									loading={props.indexing}
									onClick={props.onIndex}
								>
									Index commits
								</Button>
							)}
						</span>
					</Notice>
				)}
			{props.indexError && <Notice error>{props.indexError}</Notice>}

			<Card flush>
				<div className="git-file-summary">
					<span className="inline">
						<span className="code">{props.filePath}</span>
						<span className="muted">
							{data.isBinary
								? "Binary"
								: `${data.lineCount} ${data.lineCount === 1 ? "line" : "lines"}`}{" "}
							· {formatBytes(data.size)}
						</span>
					</span>
					<span className="inline">
						{!data.isBinary && (
							<>
								<Button
									size="small"
									variant={
										props.blameMode
											? "primary"
											: "secondary"
									}
									loading={props.blameLoading}
									onClick={props.onToggleBlame}
								>
									{props.blameMode ? "Hide blame" : "Blame"}
								</Button>
								<Button
									size="small"
									variant="ghost"
									onClick={copyContents}
								>
									<Icon name="copy" />
									{copied ? "Copied" : "Copy"}
								</Button>
							</>
						)}
					</span>
				</div>

				{data.isBinary ? (
					<div className="ui-card-body ui-card-body-alone">
						<Notice>
							Binary file ({formatBytes(data.size)}). Preview is
							not available.
						</Notice>
					</div>
				) : lines.length === 0 ? (
					<div className="ui-card-body ui-card-body-alone">
						<span className="muted">Empty file.</span>
					</div>
				) : (
					<div className="git-code-scroll">
						<table className="git-code-table">
							<tbody>
								{lines.map((line, index) => {
									const lineNumber = index + 1;
									const info = blameByLine?.get(lineNumber);
									const rowClass = info
										? `${info.band ? "git-blame-alt" : ""}${info.isStart ? " git-blame-start" : ""}`.trim()
										: undefined;
									return (
										<tr
											key={lineNumber}
											className={rowClass || undefined}
										>
											{props.blameMode && (
												<td
													className="git-blame-cell"
													title={
														info?.commit
															? `${firstLine(info.commit.message)} — ${info.commit.authorName}`
															: undefined
													}
												>
													{info?.isStart && (
														<>
															<Link
																className="git-blame-sha"
																to={`/repos/${encodeURIComponent(props.repo)}/commits/${info.sha}`}
															>
																{shortSha(
																	info.sha,
																)}
															</Link>
															<span>
																{info.commit
																	?.authorName ??
																	"Unknown"}
															</span>
															{info.commit
																?.authoredAt && (
																<>
																	{" · "}
																	<Time
																		at={
																			info
																				.commit
																				.authoredAt
																		}
																	/>
																</>
															)}
														</>
													)}
												</td>
											)}
											<td className="git-line-no">
												{lineNumber}
											</td>
											<td className="git-line-text">
												{line}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</Card>
		</div>
	);
}
