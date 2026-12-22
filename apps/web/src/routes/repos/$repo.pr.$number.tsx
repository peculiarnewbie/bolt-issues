import { createFileRoute, Link } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
	Button,
	Card,
	Empty,
	Field,
	Notice,
	Spinner,
	Status,
	Tag,
	TextArea,
	type Tone,
} from "@bolt-issues/ui";
import { createMutation, saved } from "../../components/mutation";
import {
	FileDiffPanel,
	type LoadedFileSides,
} from "../../components/git/file-diff";
import {
	commitSubject,
	formatFullDate,
	formatRelativeTime,
	shortSha,
} from "../../components/git/format";
import {
	PrCredentialPanel,
	PrTimeline,
	ReadinessPanel,
	ReviewList,
} from "../../components/git/pr-review";
import { useRepoContext } from "../../components/git/repo-context";
import { nameOf } from "../../directory";
import {
	detailOf,
	gitApi,
	type PrChanges,
	type PrComment,
	type PrEvent,
	type PrReadiness,
	type PrReview,
	type PrStatus,
	type PullRequest,
	type ReviewVerdict,
} from "../../git-api";
import { me } from "../../session";

export const Route = createFileRoute("/repos/$repo/pr/$number")({
	component: PrDetailPage,
});

const STATUS_TONE: Record<PrStatus, Tone> = {
	open: "success",
	merged: "info",
	closed: "neutral",
};

function PrDetailPage() {
	const ctx = useRepoContext();
	const params = Route.useParams();
	const prNumber = () => {
		const n = Number(params().number);
		return Number.isInteger(n) && n > 0 ? n : null;
	};

	const [pr, setPr] = createSignal<PullRequest | null>(null);
	const [readiness, setReadiness] = createSignal<PrReadiness | null>(null);
	const [changes, setChanges] = createSignal<PrChanges | null>(null);
	const [reviews, setReviews] = createSignal<PrReview[]>([]);
	const [comments, setComments] = createSignal<PrComment[]>([]);
	const [events, setEvents] = createSignal<PrEvent[]>([]);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);

	const [editing, setEditing] = createSignal(false);
	const [editTitle, setEditTitle] = createSignal("");
	const [editBody, setEditBody] = createSignal("");
	const [commentBody, setCommentBody] = createSignal("");
	const [split, setSplit] = createSignal(false);
	const [reviewError, setReviewError] = createSignal<string | null>(null);
	const [actionError, setActionError] = createSignal<string | null>(null);
	const [reviewBusy, setReviewBusy] = createSignal(false);

	const updateMutation = createMutation();
	const closeMutation = createMutation();
	const mergeMutation = createMutation();
	const commentMutation = createMutation();

	let seq = 0;

	const loadAll = async (repo: string, num: number, showSpinner: boolean) => {
		const current = ++seq;
		if (showSpinner) setLoading(true);
		setError(null);

		try {
			const prRes = await gitApi.getPullRequest(repo, num);
			if (current !== seq) return;
			if (!prRes.data) {
				setPr(null);
				setError(detailOf(prRes.error));
				return;
			}
			const loadedPr = prRes.data;
			setPr(loadedPr);

			const [readyRes, changesRes, reviewsRes, commentsRes, eventsRes] =
				await Promise.all([
					loadedPr.status === "open"
						? gitApi.getPrReadiness(repo, num).catch(() => null)
						: Promise.resolve(null),
					gitApi.getPrChanges(repo, num).catch(() => null),
					gitApi.listPrReviews(repo, num).catch(() => null),
					gitApi.listPrComments(repo, num).catch(() => null),
					gitApi.listPrEvents(repo, num).catch(() => null),
				]);
			if (current !== seq) return;

			setReadiness(readyRes?.data ?? null);
			setChanges(changesRes?.data ?? null);
			setReviews(reviewsRes?.data?.reviews ?? []);
			setComments(commentsRes?.data?.comments ?? []);
			setEvents(eventsRes?.data?.events ?? []);
		} catch (cause) {
			if (current !== seq) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (current === seq) setLoading(false);
		}
	};

	createEffect(
		() => ({ repo: ctx.repo(), num: prNumber() }),
		({ repo, num }) => {
			setEditing(false);
			setReviewError(null);
			setActionError(null);
			if (num === null) {
				setPr(null);
				setLoading(false);
				return;
			}
			void loadAll(repo, num, true);
		},
	);

	const reload = async () => {
		const num = prNumber();
		if (num === null) return;
		await Promise.all([
			loadAll(ctx.repo(), num, false),
			ctx.refreshOverview(),
		]);
	};

	const isAuthorOrMaintainer = () => {
		const current = pr();
		if (!current) return false;
		return current.authorId === me()?.id || ctx.canAdmin();
	};

	const startEdit = () => {
		const current = pr();
		if (!current) return;
		setEditTitle(current.title);
		setEditBody(current.body);
		setActionError(null);
		setEditing(true);
	};

	const saveEdit = (event: SubmitEvent) => {
		event.preventDefault();
		const current = pr();
		if (!current) return;
		const patch = {
			title: editTitle().trim(),
			body: editBody(),
		};
		if (!patch.title) return;
		setActionError(null);
		void updateMutation.run(patch, async (options) => {
			saved(
				await gitApi.updatePullRequest(
					current.repo,
					current.number,
					patch,
					options,
				),
			);
			setEditing(false);
			await reload();
		});
	};

	const toggleDraft = () => {
		const current = pr();
		if (!current) return;
		setActionError(null);
		const patch = { draft: !current.draft };
		void updateMutation.run(patch, async (options) => {
			saved(
				await gitApi.updatePullRequest(
					current.repo,
					current.number,
					patch,
					options,
				),
			);
			await reload();
		});
	};

	const closePr = () => {
		const current = pr();
		if (!current) return;
		if (
			!window.confirm(
				`Close pull request #${current.number}? Active push credentials will be revoked.`,
			)
		) {
			return;
		}
		setActionError(null);
		void closeMutation.run(
			{ repo: current.repo, number: current.number },
			async (options) => {
				saved(
					await gitApi.closePullRequest(
						current.repo,
						current.number,
						options,
					),
				);
				await reload();
			},
		);
	};

	const mergePr = (head: string) => {
		const current = pr();
		if (!current) return;
		setActionError(null);
		void mergeMutation.run(
			{ repo: current.repo, number: current.number, head },
			async (options) => {
				saved(
					await gitApi.mergePullRequest(
						current.repo,
						current.number,
						head,
						options,
					),
				);
				await reload();
			},
		);
	};

	const submitReview = async (
		verdict: ReviewVerdict,
		head: string,
		body: string,
	): Promise<boolean> => {
		const current = pr();
		if (!current) return false;
		setReviewBusy(true);
		setReviewError(null);
		try {
			const res = await gitApi.submitPrReview(
				current.repo,
				current.number,
				{
					verdict,
					head,
					...(body.trim() && { body: body.trim() }),
				},
			);
			if (res.data) {
				await reload();
				return true;
			}
			const detail = detailOf(res.error);
			if (res.status === 409) {
				setReviewError(
					`Stale head (409): ${detail} Reloading latest commits…`,
				);
				await reload();
			} else if (res.status === 403) {
				setReviewError(`Cannot review (403): ${detail}`);
			} else {
				setReviewError(detail);
			}
			return false;
		} catch (cause) {
			setReviewError(
				cause instanceof Error ? cause.message : String(cause),
			);
			return false;
		} finally {
			setReviewBusy(false);
		}
	};

	const submitComment = (event: SubmitEvent) => {
		event.preventDefault();
		const current = pr();
		const text = commentBody().trim();
		if (!current || !text) return;
		void commentMutation.run({ text, at: Date.now() }, async (options) => {
			saved(
				await gitApi.addPrComment(
					current.repo,
					current.number,
					text,
					options,
				),
			);
			setCommentBody("");
			await reload();
		});
	};

	const loadPrFile = async (
		repo: string,
		number: number,
		path: string,
	): Promise<LoadedFileSides> => {
		const res = await gitApi.getPrFile(repo, number, path);
		if (res.data) return { ok: true, file: res.data };
		return { ok: false, error: detailOf(res.error) };
	};

	return (
		<div class="page-body">
			<Show
				when={prNumber() !== null}
				fallback={
					<Empty title="Invalid pull request number">
						<Link
							to="/repos/$repo/pulls"
							params={{ repo: ctx.repo() }}
							class="text-link"
						>
							Back to pull requests →
						</Link>
					</Empty>
				}
			>
				<Show when={loading()}>
					<Spinner label="Loading pull request" />
				</Show>
				<Show when={error()}>
					{(msg) => (
						<Notice error>
							{msg()}{" "}
							<Button size="small" onClick={() => void reload()}>
								Retry
							</Button>
						</Notice>
					)}
				</Show>
				<Show when={pr()}>
					{(loaded) => (
						<div class="git-column">
							<div class="spread">
								<div class="flow">
									<Link
										to="/repos/$repo/pulls"
										params={{ repo: ctx.repo() }}
										class="text-link muted"
									>
										← Pull requests
									</Link>
									<span class="slash">/</span>
									<span class="git-mono">
										#{loaded().number}
									</span>
									<Status tone={STATUS_TONE[loaded().status]}>
										{loaded().status}
									</Status>
									<Show
										when={
											loaded().draft &&
											loaded().status === "open"
										}
									>
										<Tag>draft</Tag>
									</Show>
								</div>
								<div class="flow">
									<Show
										when={
											loaded().status === "open" &&
											isAuthorOrMaintainer()
										}
									>
										<Button
											size="small"
											variant="ghost"
											onClick={startEdit}
											disabled={editing()}
										>
											Edit
										</Button>
										<Button
											size="small"
											variant={
												loaded().draft
													? "primary"
													: "secondary"
											}
											loading={updateMutation.pending()}
											onClick={toggleDraft}
										>
											{loaded().draft
												? "Mark ready for review"
												: "Convert to draft"}
										</Button>
										<Button
											size="small"
											variant="danger"
											loading={closeMutation.pending()}
											onClick={closePr}
										>
											Close PR
										</Button>
									</Show>
								</div>
							</div>

							<Show
								when={
									actionError() ||
									updateMutation.error() ||
									closeMutation.error() ||
									mergeMutation.error()
								}
							>
								<Notice error>
									{actionError() ||
										updateMutation.error() ||
										closeMutation.error() ||
										mergeMutation.error()}
								</Notice>
							</Show>

							<div class="git-split-layout">
								<div class="git-column">
									<Show
										when={editing()}
										fallback={
											<Card
												title={loaded().title}
												detail={
													<span>
														opened by{" "}
														{nameOf(
															loaded().authorId,
														)}
													</span>
												}
											>
												<Show
													when={loaded().body}
													fallback={
														<p class="git-faint">
															No description.
														</p>
													}
												>
													<p class="git-comment-body">
														{loaded().body}
													</p>
												</Show>
											</Card>
										}
									>
										<Card title="Edit pull request">
											<form
												class="editor"
												onSubmit={saveEdit}
											>
												<Field
													label="Title"
													required
													maxlength={200}
													value={editTitle()}
													onInput={setEditTitle}
												/>
												<Field label="Description">
													{(control) => (
														<TextArea
															{...control}
															rows={5}
															maxlength={20000}
															value={editBody()}
															onInput={(e) =>
																setEditBody(
																	e
																		.currentTarget
																		.value,
																)
															}
														/>
													)}
												</Field>
												<div class="actions">
													<Button
														type="submit"
														variant="primary"
														loading={updateMutation.pending()}
													>
														Save changes
													</Button>
													<Button
														variant="ghost"
														disabled={updateMutation.pending()}
														onClick={() =>
															setEditing(false)
														}
													>
														Cancel
													</Button>
												</div>
											</form>
										</Card>
									</Show>

									<Show when={readiness()}>
										{(r) => (
											<ReadinessPanel
												readiness={r()}
												canReview={ctx.canAdmin()}
												busy={reviewBusy()}
												reviewError={reviewError()}
												onSubmitReview={submitReview}
												canMerge={ctx.canAdmin()}
												merging={mergeMutation.pending()}
												onMerge={mergePr}
											/>
										)}
									</Show>

									<Show when={changes()}>
										{(ch) => (
											<>
												<Card
													title="Commits"
													flush
													detail={
														<span>
															{
																ch().commits
																	.length
															}{" "}
															since{" "}
															<span class="git-mono">
																{shortSha(
																	ch().base,
																)}
															</span>
														</span>
													}
												>
													<Show
														when={
															ch().commits
																.length > 0
														}
														fallback={
															<div class="git-inset">
																No commits
																pushed yet.
																Generate a push
																credential to
																push to{" "}
																<span class="git-mono">
																	{
																		loaded()
																			.ref
																	}
																</span>
																.
															</div>
														}
													>
														<ul class="git-list">
															<For
																each={
																	ch().commits
																}
															>
																{(commit) => (
																	<li class="git-list-row">
																		<div class="git-row-main">
																			<Link
																				to="/repos/$repo/commits/$sha"
																				params={{
																					repo: loaded()
																						.repo,
																					sha: commit.hash,
																				}}
																				class="git-row-link"
																			>
																				{commitSubject(
																					commit.message,
																				)}
																			</Link>
																			<span class="git-faint">
																				{
																					commit.authorName
																				}{" "}
																				·{" "}
																				<span
																					title={formatFullDate(
																						commit.authoredAt,
																					)}
																				>
																					{formatRelativeTime(
																						commit.authoredAt,
																					)}
																				</span>
																			</span>
																		</div>
																		<Tag class="git-mono">
																			{shortSha(
																				commit.hash,
																			)}
																		</Tag>
																	</li>
																)}
															</For>
														</ul>
													</Show>
												</Card>

												<Card
													title="Changed files"
													detail={
														<div class="inline">
															<span>
																{
																	ch().files
																		.length
																}{" "}
																{ch().files
																	.length ===
																1
																	? "file"
																	: "files"}
																{ch().truncated
																	? " (truncated)"
																	: ""}
															</span>
															<Button
																size="small"
																variant="ghost"
																onClick={() =>
																	setSplit(
																		(v) =>
																			!v,
																	)
																}
															>
																{split()
																	? "Unified"
																	: "Split"}
															</Button>
														</div>
													}
												>
													<Show
														when={
															ch().files.length >
															0
														}
														fallback={
															<p class="git-faint">
																No file changes.
															</p>
														}
													>
														<div class="stack">
															<For
																each={
																	ch().files
																}
															>
																{(
																	file,
																	idx,
																) => (
																	<FileDiffPanel
																		file={
																			file
																		}
																		split={split()}
																		initiallyOpen={
																			idx() <
																			5
																		}
																		loadSides={() =>
																			loadPrFile(
																				loaded()
																					.repo,
																				loaded()
																					.number,
																				file.path,
																			)
																		}
																	/>
																)}
															</For>
														</div>
													</Show>
												</Card>
											</>
										)}
									</Show>

									<Show when={reviews().length > 0}>
										<ReviewList reviews={reviews()} />
									</Show>

									<Card
										title="Discussion"
										detail={
											<span>
												{comments().length}{" "}
												{comments().length === 1
													? "comment"
													: "comments"}
											</span>
										}
									>
										<div class="stack">
											<For
												each={comments()}
												fallback={
													<p class="git-faint">
														No comments yet.
													</p>
												}
											>
												{(c) => (
													<div class="git-comment-box">
														<div class="flow">
															<strong>
																{nameOf(
																	c.authorId,
																)}
															</strong>
															<span
																class="git-faint"
																title={formatFullDate(
																	c.createdAt,
																)}
															>
																·{" "}
																{formatRelativeTime(
																	c.createdAt,
																)}
															</span>
														</div>
														<p class="git-comment-body">
															{c.body}
														</p>
													</div>
												)}
											</For>
											<Show when={ctx.canWrite()}>
												<form
													class="stack"
													onSubmit={submitComment}
												>
													<TextArea
														rows={3}
														aria-label="Leave a comment"
														placeholder="Leave a comment…"
														value={commentBody()}
														onInput={(e) =>
															setCommentBody(
																e.currentTarget
																	.value,
															)
														}
													/>
													<Show
														when={commentMutation.error()}
													>
														<Notice error>
															{commentMutation.error()}
														</Notice>
													</Show>
													<div class="actions">
														<Button
															type="submit"
															variant="primary"
															loading={commentMutation.pending()}
															disabled={
																!commentBody().trim()
															}
														>
															Comment
														</Button>
													</div>
												</form>
											</Show>
										</div>
									</Card>

									<Show when={events().length > 0}>
										<PrTimeline events={events()} />
									</Show>
								</div>

								<aside class="git-column">
									<Card title="Details">
										<div>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Author
												</span>
												<span>
													{nameOf(loaded().authorId)}
												</span>
											</div>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Base
												</span>
												<span class="git-mono">
													{loaded().baseBranch} (
													{shortSha(
														loaded().baseCommit,
														8,
													)}
													)
												</span>
											</div>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Head ref
												</span>
												<span class="git-mono">
													{loaded().ref}
												</span>
											</div>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Head SHA
												</span>
												<span class="git-mono">
													{shortSha(loaded().head)}
												</span>
											</div>
											<Show when={loaded().mergeCommit}>
												{(mergeSha) => (
													<div class="git-prop-row">
														<span class="git-prop-label">
															Merge commit
														</span>
														<Link
															to="/repos/$repo/commits/$sha"
															params={{
																repo: loaded()
																	.repo,
																sha: mergeSha(),
															}}
															class="text-link git-mono"
														>
															{shortSha(
																mergeSha(),
															)}
														</Link>
													</div>
												)}
											</Show>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Created
												</span>
												<span
													class="git-muted"
													title={formatFullDate(
														loaded().createdAt,
													)}
												>
													{formatRelativeTime(
														loaded().createdAt,
													)}
												</span>
											</div>
											<div class="git-prop-row">
												<span class="git-prop-label">
													Updated
												</span>
												<span
													class="git-muted"
													title={formatFullDate(
														loaded().updatedAt,
													)}
												>
													{formatRelativeTime(
														loaded().updatedAt,
													)}
												</span>
											</div>
										</div>
									</Card>

									<PrCredentialPanel
										repo={loaded().repo}
										number={loaded().number}
										canPush={
											ctx.canWrite() &&
											isAuthorOrMaintainer()
										}
										isOpen={loaded().status === "open"}
									/>
								</aside>
							</div>
						</div>
					)}
				</Show>
			</Show>
		</div>
	);
}
