import { createFileRoute, Link } from "@tanstack/solid-router";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Match,
	Show,
	Switch,
} from "solid-js";
import {
	Button,
	Card,
	Empty,
	Notice,
	SearchField,
	Spinner,
	Tag,
} from "@bolt-issues/ui";
import { Icon } from "../../components/chrome";
import { createMutation, saved } from "../../components/mutation";
import {
	commitSubject,
	findReadme,
	formatBytes,
	formatFullDate,
	formatRelativeTime,
	parentPath,
	pathBreadcrumbs,
	shortSha,
	validateCodeSearch,
} from "../../components/git/format";
import { RefPicker } from "../../components/git/ref-picker";
import { useRepoContext } from "../../components/git/repo-context";
import {
	detailOf,
	gitApi,
	type Blame,
	type CommitSummary,
	type HistoryState,
	type RepoFile,
	type RepoTree,
} from "../../git-api";

export const Route = createFileRoute("/repos/$repo/")({
	validateSearch: validateCodeSearch,
	component: RepoCodePage,
});

function RepoCodePage() {
	const ctx = useRepoContext();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();

	const refParam = () => search().ref;
	const dirPath = () => search().path ?? "";
	const filePath = () => search().file;
	const blameMode = () => !!search().blame;

	const [tree, setTree] = createSignal<RepoTree | null>(null);
	const [file, setFile] = createSignal<RepoFile | null>(null);
	const [readme, setReadme] = createSignal<{
		name: string;
		text: string;
	} | null>(null);
	const [lastChanges, setLastChanges] = createSignal<{
		state: HistoryState;
		byName: Map<string, CommitSummary>;
	} | null>(null);
	const [blame, setBlame] = createSignal<Blame | null>(null);
	const [blameLoading, setBlameLoading] = createSignal(false);
	const [blameError, setBlameError] = createSignal<string | null>(null);
	const [loading, setLoading] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [filter, setFilter] = createSignal("");
	const [showClone, setShowClone] = createSignal(false);
	const [copiedFile, setCopiedFile] = createSignal(false);
	const [copiedClone, setCopiedClone] = createSignal(false);
	const [indexStatus, setIndexStatus] = createSignal<string | null>(null);
	const indexMutation = createMutation();

	let loadSeq = 0;
	let blameSeq = 0;

	const loadContent = async (
		repo: string,
		ref: string | undefined,
		path: string,
		selectedFile: string | undefined,
	) => {
		const seq = ++loadSeq;
		setLoading(true);
		setError(null);
		setReadme(null);
		setBlame(null);
		setBlameError(null);
		setFilter("");

		try {
			if (selectedFile) {
				setTree(null);
				setLastChanges(null);
				const res = await gitApi.getRepoFile(repo, {
					path: selectedFile,
					...(ref && { ref }),
				});
				if (seq !== loadSeq) return;
				if (res.data) {
					setFile(res.data);
				} else {
					setFile(null);
					setError(detailOf(res.error));
				}
				return;
			}

			setFile(null);
			const treeRes = await gitApi.getRepoTree(repo, {
				...(ref && { ref }),
				...(path && { path }),
			});
			if (seq !== loadSeq) return;

			if (!treeRes.data) {
				// Deep link like ?path=README.md without ?file: fall back to file view.
				if (path && treeRes.status === 404) {
					const fallback = await gitApi.getRepoFile(repo, {
						path,
						...(ref && { ref }),
					});
					if (seq !== loadSeq) return;
					if (fallback.data) {
						setTree(null);
						setFile(fallback.data);
						return;
					}
				}
				setTree(null);
				setError(detailOf(treeRes.error));
				return;
			}

			const currentTree = treeRes.data;
			setTree(currentTree);
			setLastChanges(null);

			// Load last-change commits per directory entry in the background.
			void gitApi
				.getRepoLastChanges(repo, {
					...(ref && { ref }),
					...(path && { path }),
				})
				.then(({ data }) => {
					if (seq !== loadSeq || !data) return;
					setLastChanges({
						state: data.state,
						byName: new Map(
							data.changes.map((c) => [c.name, c.commit]),
						),
					});
				})
				.catch(() => {});

			// Load README preview if present in this directory.
			const readmeEntry = findReadme(currentTree.items);
			if (readmeEntry) {
				void gitApi
					.getRepoFile(repo, {
						path: readmeEntry.path,
						...(ref && { ref }),
					})
					.then(({ data }) => {
						if (
							seq !== loadSeq ||
							!data ||
							data.binary ||
							data.tooLarge ||
							data.text === null
						)
							return;
						setReadme({ name: readmeEntry.name, text: data.text });
					})
					.catch(() => {});
			}
		} catch (cause) {
			if (seq !== loadSeq) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (seq === loadSeq) setLoading(false);
		}
	};

	const loadBlame = async (
		repo: string,
		targetPath: string,
		ref: string | undefined,
	) => {
		const seq = ++blameSeq;
		setBlameLoading(true);
		setBlameError(null);
		try {
			const res = await gitApi.getRepoBlame(repo, {
				path: targetPath,
				...(ref && { ref }),
			});
			if (seq !== blameSeq) return;
			if (res.data) setBlame(res.data);
			else setBlameError(detailOf(res.error));
		} catch (cause) {
			if (seq !== blameSeq) return;
			setBlameError(
				cause instanceof Error ? cause.message : String(cause),
			);
		} finally {
			if (seq === blameSeq) setBlameLoading(false);
		}
	};

	const isEmptyRepo = () =>
		!!ctx.overview() && !ctx.overview()!.mainCommit && !refParam();

	createEffect(
		() => ({
			repo: ctx.repo(),
			ref: refParam(),
			path: dirPath(),
			file: filePath(),
			hasCommits: !!ctx.overview()?.mainCommit || !!refParam(),
		}),
		({ repo, ref, path, file: selectedFile, hasCommits }) => {
			if (!hasCommits) {
				setTree(null);
				setFile(null);
				setError(null);
				return;
			}
			void loadContent(repo, ref, path, selectedFile);
		},
	);

	createEffect(
		() => ({
			repo: ctx.repo(),
			ref: refParam(),
			target: file()?.path,
			wantBlame: blameMode(),
		}),
		({ repo, ref, target, wantBlame }) => {
			if (wantBlame && target) {
				void loadBlame(repo, target, ref);
			}
		},
	);

	const triggerIndex = () => {
		setIndexStatus(null);
		void indexMutation.run(
			{ repo: ctx.repo(), at: Date.now() },
			async (opt) => {
				const res = saved(
					await gitApi.indexRepoCommits(
						ctx.repo(),
						{ limit: 100 },
						opt,
					),
				);
				setIndexStatus(
					res.pending > 0
						? `Indexed ${res.indexed} commits (${res.pending} remaining).`
						: `Indexed ${res.indexed} commits.`,
				);
				const activeFile = file()?.path;
				if (blameMode() && activeFile) {
					void loadBlame(ctx.repo(), activeFile, refParam());
				} else {
					void loadContent(
						ctx.repo(),
						refParam(),
						dirPath(),
						filePath(),
					);
				}
			},
		);
	};

	const activePath = () => file()?.path ?? filePath() ?? dirPath();
	const breadcrumbs = createMemo(() => pathBreadcrumbs(activePath()));

	const sortedEntries = createMemo(() => {
		const items = tree()?.items ?? [];
		const q = filter().trim().toLowerCase();
		const filtered = q
			? items.filter((item) => item.name.toLowerCase().includes(q))
			: items;
		return [...filtered].sort((a, b) => {
			if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
	});

	const cloneCommand = () => {
		const remote = ctx.overview()?.cloneUrl;
		return remote ? `git clone ${remote}` : "";
	};

	const copyText = async (text: string, setFlag: (v: boolean) => void) => {
		try {
			await navigator.clipboard.writeText(text);
			setFlag(true);
			setTimeout(() => setFlag(false), 1800);
		} catch {
			// Ignore clipboard failures.
		}
	};

	return (
		<>
			<div class="git-toolbar">
				<RefPicker
					repo={ctx.repo()}
					defaultBranch={ctx.overview()?.defaultBranch ?? "main"}
					currentRef={refParam()}
					onPick={(nextRef) =>
						void navigate({
							search: (prev) => ({
								...prev,
								ref: nextRef,
							}),
						})
					}
				/>
				<Show when={refParam()}>
					<Button
						size="small"
						variant="ghost"
						onClick={() =>
							void navigate({
								search: (prev) => ({ ...prev, ref: undefined }),
							})
						}
					>
						Reset to {ctx.overview()?.defaultBranch ?? "main"}
					</Button>
				</Show>
				<nav aria-label="Repository path" class="git-breadcrumbs">
					<Link
						to="/repos/$repo"
						params={{ repo: ctx.repo() }}
						search={{
							...(refParam() && { ref: refParam() }),
						}}
						class={
							breadcrumbs().length === 0
								? "git-crumb-current"
								: "git-crumb-link"
						}
					>
						{ctx.repo()}
					</Link>
					<For each={breadcrumbs()}>
						{(part, idx) => {
							const isLast = () =>
								idx() === breadcrumbs().length - 1;
							return (
								<>
									<span class="slash">/</span>
									<Show
										when={!isLast()}
										fallback={
											<span class="git-crumb-current">
												{part.name}
											</span>
										}
									>
										<Link
											to="/repos/$repo"
											params={{ repo: ctx.repo() }}
											search={{
												...(refParam() && {
													ref: refParam(),
												}),
												path: part.path,
											}}
											class="git-crumb-link"
										>
											{part.name}
										</Link>
									</Show>
								</>
							);
						}}
					</For>
				</nav>
				<div class="git-toolbar-end">
					<Show when={tree() && !file()}>
						<SearchField
							label="Filter directory"
							placeholder="Filter files…"
							value={filter()}
							onInput={setFilter}
						/>
					</Show>
					<Show when={ctx.overview()?.cloneUrl}>
						<Button
							size="small"
							onClick={() => setShowClone((v) => !v)}
						>
							<Icon name="code" />
							Clone
						</Button>
					</Show>
				</div>
			</div>

			<div class="page-body">
				<div class="git-column">
					<Show when={showClone() && ctx.overview()?.cloneUrl}>
						<Card title="Clone repository">
							<div class="stack">
								<div class="git-code-block">
									<pre class="git-code-pre">
										{cloneCommand()}
									</pre>
									<Button
										size="small"
										variant="ghost"
										onClick={() =>
											void copyText(
												cloneCommand(),
												setCopiedClone,
											)
										}
									>
										<Icon
											name={
												copiedClone() ? "check" : "copy"
											}
										/>
										{copiedClone() ? "Copied" : "Copy"}
									</Button>
								</div>
								<p class="git-faint">
									Git asks for a password. Use an{" "}
									<Link class="text-link" to="/tokens">
										access token
									</Link>{" "}
									with any username.
								</p>
							</div>
						</Card>
					</Show>

					<Show when={indexStatus()}>
						{(msg) => <Notice>{msg()}</Notice>}
					</Show>
					<Show when={indexMutation.error()}>
						<Notice error>{indexMutation.error()}</Notice>
					</Show>

					<Switch>
						<Match when={isEmptyRepo()}>
							<Empty title="This repository is empty">
								<p>
									Nothing has been pushed to{" "}
									<strong>{ctx.repo()}</strong> yet.
								</p>
								<Show when={ctx.overview()?.cloneUrl}>
									<div class="git-code-block">
										<pre class="git-code-pre">
											{`git remote add origin ${ctx.overview()!.cloneUrl}\ngit push -u origin ${ctx.overview()!.defaultBranch}`}
										</pre>
									</div>
									<p>
										Use an{" "}
										<Link class="text-link" to="/tokens">
											access token
										</Link>{" "}
										with repos.write as the password.
									</p>
								</Show>
							</Empty>
						</Match>
						<Match when={loading()}>
							<Spinner label="Loading repository content" />
						</Match>
						<Match when={error()}>
							{(msg) => <Notice error>{msg()}</Notice>}
						</Match>
						<Match when={file()}>
							{(loadedFile) => (
								<FileViewer
									repo={ctx.repo()}
									refParam={refParam()}
									file={loadedFile()}
									blameMode={blameMode()}
									blame={blame()}
									blameLoading={blameLoading()}
									blameError={blameError()}
									canWrite={ctx.canWrite()}
									indexing={indexMutation.pending()}
									copied={copiedFile()}
									onToggleBlame={(next) =>
										void navigate({
											search: (prev) => ({
												...prev,
												blame: next ? true : undefined,
											}),
										})
									}
									onCopy={() =>
										loadedFile().text !== null &&
										void copyText(
											loadedFile().text!,
											setCopiedFile,
										)
									}
									onIndex={triggerIndex}
								/>
							)}
						</Match>
						<Match when={tree()}>
							{(loadedTree) => (
								<>
									<Show
										when={
											lastChanges() &&
											lastChanges()!.state !== "ready"
										}
									>
										<Notice>
											<div class="spread">
												<span>
													Commit index is{" "}
													{lastChanges()!.state}; last
													changes may be incomplete.
												</span>
												<Show when={ctx.canWrite()}>
													<Button
														size="small"
														loading={indexMutation.pending()}
														onClick={triggerIndex}
													>
														Index commits
													</Button>
												</Show>
											</div>
										</Notice>
									</Show>
									<Card
										title={dirPath() || "/"}
										flush
										detail={
											<span class="git-mono">
												{shortSha(loadedTree().commit)}
											</span>
										}
									>
										<div class="table-scroll">
											<table
												aria-label="Directory entries"
												class="git-tree-table"
											>
												<tbody>
													<Show when={dirPath()}>
														<tr class="git-tree-row">
															<td
																colspan={3}
																class="git-tree-cell-name"
															>
																<Link
																	to="/repos/$repo"
																	params={{
																		repo: ctx.repo(),
																	}}
																	search={{
																		...(refParam() && {
																			ref: refParam(),
																		}),
																		...(parentPath(
																			dirPath(),
																		) && {
																			path: parentPath(
																				dirPath(),
																			),
																		}),
																	}}
																	class="git-tree-entry-link"
																>
																	<Icon name="folder" />
																	..
																</Link>
															</td>
														</tr>
													</Show>
													<For
														each={sortedEntries()}
														fallback={
															<tr>
																<td
																	colspan={3}
																	class="git-inset"
																>
																	{filter()
																		? "No matching entries."
																		: "Empty directory."}
																</td>
															</tr>
														}
													>
														{(entry) => {
															const last = () =>
																lastChanges()?.byName.get(
																	entry.name,
																);
															return (
																<tr class="git-tree-row">
																	<td class="git-tree-cell-name">
																		<Link
																			to="/repos/$repo"
																			params={{
																				repo: ctx.repo(),
																			}}
																			search={
																				entry.kind ===
																				"directory"
																					? {
																							...(refParam() && {
																								ref: refParam(),
																							}),
																							path: entry.path,
																						}
																					: {
																							...(refParam() && {
																								ref: refParam(),
																							}),
																							...(dirPath() && {
																								path: dirPath(),
																							}),
																							file: entry.path,
																						}
																			}
																			class="git-tree-entry-link"
																		>
																			<Icon
																				name={
																					entry.kind ===
																					"directory"
																						? "folder"
																						: "file"
																				}
																			/>
																			<span>
																				{
																					entry.name
																				}
																			</span>
																		</Link>
																	</td>
																	<td class="git-tree-cell-msg">
																		<Show
																			when={last()}
																		>
																			{(
																				c,
																			) => (
																				<Link
																					to="/repos/$repo/commits/$sha"
																					params={{
																						repo: ctx.repo(),
																						sha: c()
																							.hash,
																					}}
																					class="text-link muted"
																					title={`${commitSubject(c().message)} (${c().authorName})`}
																				>
																					{commitSubject(
																						c()
																							.message,
																					)}
																				</Link>
																			)}
																		</Show>
																	</td>
																	<td class="git-tree-cell-time">
																		<Show
																			when={last()}
																		>
																			{(
																				c,
																			) => (
																				<span
																					title={`${c().authorName} · ${formatFullDate(c().authoredAt)}`}
																				>
																					{formatRelativeTime(
																						c()
																							.authoredAt,
																					)}
																				</span>
																			)}
																		</Show>
																	</td>
																</tr>
															);
														}}
													</For>
												</tbody>
											</table>
										</div>
									</Card>

									<Show when={readme()}>
										{(doc) => (
											<Card title={doc().name}>
												<pre class="git-readme-body">
													{doc().text}
												</pre>
											</Card>
										)}
									</Show>
								</>
							)}
						</Match>
					</Switch>
				</div>
			</div>
		</>
	);
}

function FileViewer(props: {
	repo: string;
	refParam: string | undefined;
	file: RepoFile;
	blameMode: boolean;
	blame: Blame | null;
	blameLoading: boolean;
	blameError: string | null;
	canWrite: boolean;
	indexing: boolean;
	copied: boolean;
	onToggleBlame: (blame: boolean) => void;
	onCopy: () => void;
	onIndex: () => void;
}) {
	const lines = createMemo(() => {
		if (props.file.text === null) return [];
		const raw = props.file.text.replace(/\r\n/g, "\n").split("\n");
		if (raw.length > 1 && raw[raw.length - 1] === "") raw.pop();
		return raw;
	});

	const blameByLine = createMemo(() => {
		const data = props.blame;
		if (!data) return null;
		const commits = new Map(data.commits.map((c) => [c.hash, c]));
		const startMap = new Map<
			number,
			{ count: number; commit: CommitSummary | undefined; hash: string }
		>();
		for (const range of data.ranges) {
			startMap.set(range.start, {
				count: range.count,
				commit: commits.get(range.commit),
				hash: range.commit,
			});
		}
		return startMap;
	});

	return (
		<Card
			title={props.file.path}
			flush
			detail={
				<div class="inline">
					<span>{formatBytes(props.file.size)}</span>
					<Show when={!props.file.binary && !props.file.tooLarge}>
						<span>· {lines().length} lines</span>
					</Show>
					<Link
						to="/repos/$repo/commits"
						params={{ repo: props.repo }}
						search={{
							...(props.refParam && { ref: props.refParam }),
							path: props.file.path,
							kind: "file",
						}}
						class="text-link"
					>
						History
					</Link>
					<Show when={!props.file.binary && !props.file.tooLarge}>
						<Button
							size="small"
							variant={props.blameMode ? "primary" : "secondary"}
							onClick={() =>
								props.onToggleBlame(!props.blameMode)
							}
						>
							<Icon name="blame" />
							Blame
						</Button>
						<Button
							size="small"
							variant="ghost"
							onClick={props.onCopy}
						>
							<Icon name={props.copied ? "check" : "copy"} />
							{props.copied ? "Copied" : "Copy"}
						</Button>
					</Show>
				</div>
			}
		>
			<Switch>
				<Match when={props.file.binary}>
					<div class="git-inset">
						Binary file ({formatBytes(props.file.size)}) — cannot
						display inline.
					</div>
				</Match>
				<Match when={props.file.tooLarge}>
					<div class="git-inset">
						File is too large ({formatBytes(props.file.size)}) to
						display inline. Clone the repository to inspect it.
					</div>
				</Match>
				<Match when={props.blameMode}>
					<div class="stack">
						<Show when={props.blameError}>
							{(err) => (
								<div class="git-inset">
									<Notice error>{err()}</Notice>
								</div>
							)}
						</Show>
						<Show
							when={props.blame && props.blame.state !== "ready"}
						>
							<div class="git-inset">
								<Notice>
									<div class="spread">
										<span>
											Blame index is{" "}
											<Tag>{props.blame!.state}</Tag>.
											Index commits to attribute every
											line.
										</span>
										<Show when={props.canWrite}>
											<Button
												size="small"
												loading={props.indexing}
												onClick={props.onIndex}
											>
												Index commits
											</Button>
										</Show>
									</div>
								</Notice>
							</div>
						</Show>
						<Show
							when={!props.blameLoading}
							fallback={
								<div class="git-inset">
									<Spinner label="Loading blame" />
								</div>
							}
						>
							<div class="git-code-wrap">
								<table class="git-code-table">
									<tbody>
										<For each={lines()}>
											{(line, idx) => {
												const lineNum = idx() + 1;
												const range = () =>
													blameByLine()?.get(lineNum);
												return (
													<tr
														class={
															range()
																? "git-blame-first"
																: undefined
														}
													>
														<Show when={range()}>
															{(r) => (
																<td
																	rowspan={
																		r()
																			.count
																	}
																	class="git-blame-cell"
																>
																	<div class="git-blame-header">
																		<Link
																			to="/repos/$repo/commits/$sha"
																			params={{
																				repo: props.repo,
																				sha: r()
																					.hash,
																			}}
																			class="text-link git-mono"
																		>
																			{shortSha(
																				r()
																					.hash,
																				8,
																			)}
																		</Link>
																		<Show
																			when={
																				r()
																					.commit
																			}
																		>
																			{(
																				c,
																			) => (
																				<span
																					title={formatFullDate(
																						c()
																							.authoredAt,
																					)}
																				>
																					{formatRelativeTime(
																						c()
																							.authoredAt,
																					)}
																				</span>
																			)}
																		</Show>
																	</div>
																	<Show
																		when={
																			r()
																				.commit
																		}
																	>
																		{(
																			c,
																		) => (
																			<>
																				<div
																					class="git-blame-subject"
																					title={commitSubject(
																						c()
																							.message,
																					)}
																				>
																					{commitSubject(
																						c()
																							.message,
																					)}
																				</div>
																				<div class="truncate">
																					{
																						c()
																							.authorName
																					}
																				</div>
																			</>
																		)}
																	</Show>
																</td>
															)}
														</Show>
														<td class="git-line-num">
															{lineNum}
														</td>
														<td class="git-code-cell">
															{line}
														</td>
													</tr>
												);
											}}
										</For>
									</tbody>
								</table>
							</div>
						</Show>
					</div>
				</Match>
				<Match when={true}>
					<div class="git-code-wrap">
						<table class="git-code-table">
							<tbody>
								<For each={lines()}>
									{(line, idx) => (
										<tr>
											<td class="git-line-num">
												{idx() + 1}
											</td>
											<td class="git-code-cell">
												{line}
											</td>
										</tr>
									)}
								</For>
							</tbody>
						</table>
					</div>
				</Match>
			</Switch>
		</Card>
	);
}
