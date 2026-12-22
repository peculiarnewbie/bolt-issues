import { createFileRoute, Link } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Button, Card, Empty, Notice, Spinner, Tag } from "@bolt-issues/ui";
import { Icon } from "../../components/chrome";
import { createMutation, saved } from "../../components/mutation";
import {
	commitSubject,
	formatFullDate,
	formatRelativeTime,
	groupCommitsByDay,
	shortSha,
	validateCommitsSearch,
} from "../../components/git/format";
import { RefPicker } from "../../components/git/ref-picker";
import { useRepoContext } from "../../components/git/repo-context";
import {
	detailOf,
	gitApi,
	type CommitStats,
	type CommitSummary,
	type HistoryState,
	type RepoAuthor,
} from "../../git-api";

export const Route = createFileRoute("/repos/$repo/commits/")({
	validateSearch: validateCommitsSearch,
	component: RepoCommitsPage,
});

type CommitRow = {
	commit: CommitSummary;
	stats: CommitStats | null;
};

const PAGE_LIMIT = 50;

function RepoCommitsPage() {
	const ctx = useRepoContext();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();

	const refParam = () => search().ref;
	const authorParam = () => search().author;
	const pathParam = () => search().path;
	const kindParam = () => search().kind;
	const isFiltered = () => !!authorParam() || !!pathParam();

	const [rows, setRows] = createSignal<CommitRow[]>([]);
	const [nextCursor, setNextCursor] = createSignal<string | null>(null);
	const [historyState, setHistoryState] = createSignal<HistoryState | null>(
		null,
	);
	const [authors, setAuthors] = createSignal<RepoAuthor[]>([]);
	const [pathInput, setPathInput] = createSignal(pathParam() ?? "");
	const [loading, setLoading] = createSignal(false);
	const [loadingMore, setLoadingMore] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [indexNotice, setIndexNotice] = createSignal<string | null>(null);
	const indexMutation = createMutation();

	let loadSeq = 0;

	createEffect(pathParam, (p) => {
		setPathInput(p ?? "");
	});

	const fetchAuthors = async (repo: string) => {
		try {
			const { data } = await gitApi.listRepoAuthors(repo);
			if (data) setAuthors(data.authors);
		} catch {
			// Authors list is optional when index is empty.
		}
	};

	const loadPage = async (append: boolean) => {
		const repo = ctx.repo();
		const seq = ++loadSeq;
		if (append) setLoadingMore(true);
		else {
			setLoading(true);
			setError(null);
		}

		try {
			if (isFiltered()) {
				const res = await gitApi.listRepoChanges(repo, {
					...(refParam() && { ref: refParam() }),
					...(pathParam() && { path: pathParam() }),
					...(kindParam() && { kind: kindParam() }),
					...(authorParam() && { authors: authorParam() }),
					...(append && nextCursor() && { cursor: nextCursor()! }),
					limit: PAGE_LIMIT,
				});
				if (seq !== loadSeq) return;
				if (!res.data) {
					setError(detailOf(res.error));
					return;
				}
				setHistoryState(res.data.state);
				const nextRows: CommitRow[] = res.data.items.map((item) => ({
					commit: item.commit,
					stats: item.stats,
				}));
				setRows((prev) => (append ? [...prev, ...nextRows] : nextRows));
				setNextCursor(res.data.next);
			} else {
				const cursorRef = append
					? (nextCursor() ?? undefined)
					: refParam();
				const res = await gitApi.listRepoCommits(repo, {
					...(cursorRef && { ref: cursorRef }),
					limit: PAGE_LIMIT,
				});
				if (seq !== loadSeq) return;
				if (!res.data) {
					setError(detailOf(res.error));
					return;
				}
				const statsMap = res.data.stats;
				const nextRows: CommitRow[] = res.data.items.map((commit) => ({
					commit,
					stats: statsMap[commit.hash] ?? null,
				}));
				setRows((prev) => (append ? [...prev, ...nextRows] : nextRows));
				setNextCursor(res.data.next);

				if (!append) {
					// Probe index readiness silently so we can offer "Index commits".
					void gitApi
						.listRepoChanges(repo, {
							...(refParam() && { ref: refParam() }),
							limit: 1,
						})
						.then(({ data }) => {
							if (seq === loadSeq && data) {
								setHistoryState(data.state);
							}
						})
						.catch(() => {});
				}
			}
		} catch (cause) {
			if (seq !== loadSeq) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (seq === loadSeq) {
				setLoading(false);
				setLoadingMore(false);
			}
		}
	};

	createEffect(
		() => ctx.repo(),
		(repo) => {
			void fetchAuthors(repo);
		},
	);

	createEffect(
		() => ({
			repo: ctx.repo(),
			ref: refParam(),
			author: authorParam(),
			path: pathParam(),
			kind: kindParam(),
			hasCommits: !!ctx.overview()?.mainCommit || !!refParam(),
		}),
		({ hasCommits }) => {
			if (!hasCommits) {
				setRows([]);
				setNextCursor(null);
				return;
			}
			void loadPage(false);
		},
	);

	const triggerIndex = () => {
		setIndexNotice(null);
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
				setIndexNotice(
					res.pending > 0
						? `Indexed ${res.indexed} commits (${res.pending} pending — click again to continue).`
						: `Indexed ${res.indexed} commits. Commit index is up to date.`,
				);
				await Promise.all([fetchAuthors(ctx.repo()), loadPage(false)]);
			},
		);
	};

	const applyPath = (event: SubmitEvent) => {
		event.preventDefault();
		const cleaned = pathInput()
			.trim()
			.replace(/^\/+|\/+$/g, "");
		void navigate({
			search: (prev) => ({
				...prev,
				path: cleaned || undefined,
				kind: cleaned ? prev.kind : undefined,
			}),
		});
	};

	const grouped = createMemo(() =>
		groupCommitsByDay(rows(), (row) => row.commit.authoredAt),
	);

	return (
		<>
			<div class="git-toolbar">
				<RefPicker
					repo={ctx.repo()}
					defaultBranch={ctx.overview()?.defaultBranch ?? "main"}
					currentRef={refParam()}
					onPick={(nextRef) =>
						void navigate({
							search: (prev) => ({ ...prev, ref: nextRef }),
						})
					}
				/>
				<select
					aria-label="Filter by author"
					value={authorParam() ?? ""}
					onChange={(e) =>
						void navigate({
							search: (prev) => ({
								...prev,
								author: e.currentTarget.value || undefined,
							}),
						})
					}
				>
					<option value="">All authors</option>
					<For each={authors()}>
						{(a) => (
							<option value={a.email}>
								{a.name} ({a.commits})
							</option>
						)}
					</For>
				</select>
				<form class="inline" onSubmit={applyPath}>
					<input
						class="input"
						type="text"
						aria-label="Filter by path"
						placeholder="Filter by path (e.g. src/app.ts)"
						value={pathInput()}
						onInput={(e) => setPathInput(e.currentTarget.value)}
					/>
					<Button size="small" type="submit">
						Filter
					</Button>
				</form>
				<Show when={authorParam() || pathParam()}>
					<Button
						size="small"
						variant="ghost"
						onClick={() =>
							void navigate({
								search: (prev) => ({
									ref: prev.ref,
								}),
							})
						}
					>
						Clear filters
					</Button>
				</Show>
				<div class="git-toolbar-end">
					<Show when={ctx.canWrite()}>
						<Button
							size="small"
							loading={indexMutation.pending()}
							onClick={triggerIndex}
						>
							<Icon name="refresh" />
							Index commits
						</Button>
					</Show>
				</div>
			</div>

			<div class="page-body">
				<div class="git-column">
					<Show when={indexNotice()}>
						{(msg) => <Notice>{msg()}</Notice>}
					</Show>
					<Show when={indexMutation.error()}>
						<Notice error>{indexMutation.error()}</Notice>
					</Show>
					<Show when={historyState() && historyState() !== "ready"}>
						<Notice tone="warning">
							<div class="spread">
								<span>
									Commit index state:{" "}
									<strong>{historyState()}</strong>. Author
									and path filters cover indexed commits only.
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

					<Show
						when={ctx.overview()?.mainCommit || refParam()}
						fallback={
							<Empty title="No commits yet">
								Push commits to {ctx.repo()} to view history.
							</Empty>
						}
					>
						<Show when={error()}>
							{(msg) => <Notice error>{msg()}</Notice>}
						</Show>
						<Show
							when={!loading()}
							fallback={<Spinner label="Loading commits" />}
						>
							<Show
								when={rows().length > 0}
								fallback={
									<Empty title="No matching commits">
										{isFiltered()
											? "Try clearing your author or path filters, or index more commits."
											: "No commits found on this ref."}
									</Empty>
								}
							>
								<Card flush>
									<For each={grouped()}>
										{(group) => (
											<>
												<div class="git-day-heading">
													{group.label}
												</div>
												<ul class="git-list">
													<For each={group.items}>
														{(row) => (
															<li class="git-list-row">
																<div class="git-row-main">
																	<div class="git-row-line">
																		<Link
																			to="/repos/$repo/commits/$sha"
																			params={{
																				repo: ctx.repo(),
																				sha: row
																					.commit
																					.hash,
																			}}
																			class="git-row-link"
																		>
																			{commitSubject(
																				row
																					.commit
																					.message,
																			)}
																		</Link>
																	</div>
																	<div class="inline">
																		<button
																			type="button"
																			class="text-link muted"
																			title={`Filter by ${row.commit.authorEmail}`}
																			onClick={() =>
																				void navigate(
																					{
																						search: (
																							prev,
																						) => ({
																							...prev,
																							author: row
																								.commit
																								.authorEmail,
																						}),
																					},
																				)
																			}
																		>
																			{
																				row
																					.commit
																					.authorName
																			}
																		</button>
																		<span
																			class="git-faint"
																			title={formatFullDate(
																				row
																					.commit
																					.authoredAt,
																			)}
																		>
																			·{" "}
																			{formatRelativeTime(
																				row
																					.commit
																					.authoredAt,
																			)}
																		</span>
																	</div>
																</div>
																<div class="git-row-end">
																	<Show
																		when={
																			row.stats
																		}
																	>
																		{(
																			stats,
																		) => (
																			<span class="inline">
																				<Show
																					when={
																						stats()
																							.added >
																						0
																					}
																				>
																					<span class="git-stat-added">
																						+
																						{
																							stats()
																								.added
																						}
																					</span>
																				</Show>
																				<Show
																					when={
																						stats()
																							.modified >
																						0
																					}
																				>
																					<span class="git-stat-modified">
																						~
																						{
																							stats()
																								.modified
																						}
																					</span>
																				</Show>
																				<Show
																					when={
																						stats()
																							.deleted >
																						0
																					}
																				>
																					<span class="git-stat-deleted">
																						-
																						{
																							stats()
																								.deleted
																						}
																					</span>
																				</Show>
																			</span>
																		)}
																	</Show>
																	<Link
																		to="/repos/$repo/commits/$sha"
																		params={{
																			repo: ctx.repo(),
																			sha: row
																				.commit
																				.hash,
																		}}
																	>
																		<Tag class="git-mono">
																			{shortSha(
																				row
																					.commit
																					.hash,
																			)}
																		</Tag>
																	</Link>
																</div>
															</li>
														)}
													</For>
												</ul>
											</>
										)}
									</For>
								</Card>

								<Show when={nextCursor()}>
									<div class="inline">
										<Button
											loading={loadingMore()}
											onClick={() => void loadPage(true)}
										>
											Load older commits
										</Button>
									</div>
								</Show>
							</Show>
						</Show>
					</Show>
				</div>
			</div>
		</>
	);
}
