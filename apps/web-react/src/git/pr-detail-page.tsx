import "@bolt-issues/client/styles/issue-detail.css";
import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import { formatFullDateTime } from "@bolt-issues/client/dates";
import {
	artifactsTags,
	useCompareCommits,
	useInvalidateArtifacts,
} from "@cloudflare/artifacts/react";
import {
	useCallback,
	useEffect,
	useMemo,
	useState,
	type FormEvent,
} from "react";
import { Avatar, Icon, Time } from "../components/chrome";
import { useDirectory, useMutation } from "../hooks";
import { Link } from "../router";
import {
	Button,
	Card,
	Field,
	Notice,
	Spinner,
	Status,
	Tag,
	TextArea,
	type Tone,
} from "../ui";
import type {
	CheckState,
	PrChanges,
	PrComment,
	PrCredential,
	PrEvent,
	PrFile,
	PrReadiness,
	PrReview,
	PullRequest,
	ReviewVerdict,
} from "./api";
import { firstLine, shortSha } from "./diff";
import {
	ArtifactFileDiffCard,
	fileStatusTone,
	TextPairDiff,
} from "./diff-viewer";
import { ARTIFACTS_NAMESPACE, useGitApi } from "./provider";
import { prStatusBadge } from "./pulls-page";
import { RepoLayout } from "./repo-layout";

type PrSubTab = "conversation" | "commits" | "files";

function checkTone(state: CheckState | null): Tone {
	switch (state) {
		case "passing":
			return "success";
		case "failing":
			return "danger";
		case "pending":
			return "warning";
		default:
			return "neutral";
	}
}

function eventSummary(event: PrEvent): string {
	switch (event.kind) {
		case "opened":
			return "opened this pull request";
		case "pushed":
			return event.head
				? `pushed commit ${shortSha(event.head)}`
				: "pushed new commits";
		case "ready":
			return "marked this pull request ready for review";
		case "drafted":
			return "converted this pull request to draft";
		case "review":
			return event.detail || "submitted a review";
		case "closed":
			return "closed this pull request";
		case "merged":
			return "merged this pull request";
		default:
			return event.detail || event.kind;
	}
}

export function PrDetailPage(props: { repo: string; number: number; me: Me }) {
	return (
		<RepoLayout repo={props.repo} tab="pulls" subTitle={`#${props.number}`}>
			{({ overview, reloadOverview }) => (
				<PrDetailView
					repo={props.repo}
					number={props.number}
					me={props.me}
					isMaintainer={overview?.access === "maintainer"}
					onOverviewChange={reloadOverview}
				/>
			)}
		</RepoLayout>
	);
}

export function PrDetailView(props: {
	repo: string;
	number: number;
	me: Me;
	isMaintainer: boolean;
	onOverviewChange: () => void;
}) {
	const gitApi = useGitApi();
	const invalidateArtifacts = useInvalidateArtifacts();
	const { nameOf } = useDirectory();

	const [pr, setPr] = useState<PullRequest | null>(null);
	const [readiness, setReadiness] = useState<PrReadiness | null>(null);
	const [changes, setChanges] = useState<PrChanges | null>(null);
	const [reviews, setReviews] = useState<PrReview[]>([]);
	const [comments, setComments] = useState<PrComment[]>([]);
	const [events, setEvents] = useState<PrEvent[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [subTab, setSubTab] = useState<PrSubTab>("conversation");

	// Edit title/body state
	const [editing, setEditing] = useState(false);
	const [editTitle, setEditTitle] = useState("");
	const [editBody, setEditBody] = useState("");
	const editMutation = useMutation();
	const stateMutation = useMutation();
	const commentMutation = useMutation();
	const [commentDraft, setCommentDraft] = useState("");

	// Review submission state (surfaces 409 stale head & 403 self-approval distinctly)
	const [reviewVerdict, setReviewVerdict] =
		useState<ReviewVerdict>("approve");
	const [reviewBody, setReviewBody] = useState("");
	const [reviewBusy, setReviewBusy] = useState(false);
	const [reviewError, setReviewError] = useState<{
		status: number;
		message: string;
	} | null>(null);

	// Push/Fetch credentials state
	const [credential, setCredential] = useState<PrCredential | null>(null);
	const [credBusyMode, setCredBusyMode] = useState<"read" | "write" | null>(
		null,
	);
	const [credError, setCredError] = useState<string | null>(null);
	const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

	const canWrite = props.me.permissions.includes("repos.write");
	const canEdit =
		canWrite && (pr?.authorId === props.me.id || props.isMaintainer);

	const loadAll = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [
				prRes,
				readinessRes,
				changesRes,
				reviewsRes,
				commentsRes,
				eventsRes,
			] = await Promise.all([
				gitApi.getPullRequest(props.repo, props.number),
				gitApi.getPrReadiness(props.repo, props.number),
				gitApi.getPrChanges(props.repo, props.number),
				gitApi.listPrReviews(props.repo, props.number),
				gitApi.listPrComments(props.repo, props.number),
				gitApi.listPrEvents(props.repo, props.number),
			]);
			if (!prRes.data) {
				setError(detailOf(prRes.error));
				return;
			}
			setPr(prRes.data);
			if (readinessRes.data) setReadiness(readinessRes.data);
			if (changesRes.data) setChanges(changesRes.data);
			if (reviewsRes.data) setReviews(reviewsRes.data.reviews);
			if (commentsRes.data) setComments(commentsRes.data.comments);
			if (eventsRes.data) setEvents(eventsRes.data.events);
		} catch {
			setError("Could not load pull request.");
		} finally {
			setLoading(false);
		}
	}, [gitApi, props.repo, props.number]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	function refreshAll() {
		invalidateArtifacts({
			tags: [artifactsTags.repo(ARTIFACTS_NAMESPACE, props.repo)],
		});
		void loadAll();
	}

	function startEditing() {
		if (!pr) return;
		setEditTitle(pr.title);
		setEditBody(pr.body);
		editMutation.clearError();
		setEditing(true);
	}

	function saveEdit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const title = editTitle.trim();
		if (!title) return;
		const input = { title, body: editBody };
		void editMutation.run(input, async (opts) => {
			const updated = saved(
				await gitApi.updatePullRequest(
					props.repo,
					props.number,
					input,
					opts,
				),
			);
			setPr(updated);
			setEditing(false);
		});
	}

	function toggleDraft() {
		if (!pr) return;
		const nextDraft = !pr.draft;
		void stateMutation.run(
			{ action: "draft", draft: nextDraft },
			async (opts) => {
				saved(
					await gitApi.updatePullRequest(
						props.repo,
						props.number,
						{ draft: nextDraft },
						opts,
					),
				);
				await loadAll();
			},
		);
	}

	function closePr() {
		if (!pr || pr.status !== "open") return;
		void stateMutation.run({ action: "close" }, async (opts) => {
			saved(
				await gitApi.closePullRequest(props.repo, props.number, opts),
			);
			props.onOverviewChange();
			await loadAll();
		});
	}

	function postComment(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const body = commentDraft.trim();
		if (!body) return;
		void commentMutation.run({ body }, async (opts) => {
			const added = saved(
				await gitApi.addPrComment(props.repo, props.number, body, opts),
			);
			setComments((prev) => [...prev, added]);
			setCommentDraft("");
		});
	}

	async function submitReview(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!pr?.head || reviewBusy) return;
		setReviewBusy(true);
		setReviewError(null);
		try {
			const result = await gitApi.submitPrReview(
				props.repo,
				props.number,
				{
					verdict: reviewVerdict,
					head: pr.head,
					...(reviewBody.trim() ? { body: reviewBody.trim() } : {}),
				},
			);
			if (result.error || !result.data) {
				setReviewError({
					status: result.status,
					message: detailOf(result.error),
				});
				return;
			}
			setReviewBody("");
			await loadAll();
		} catch {
			setReviewError({
				status: 0,
				message: "Could not submit review. Try again.",
			});
		} finally {
			setReviewBusy(false);
		}
	}

	async function mintCredential(mode: "read" | "write") {
		if (credBusyMode) return;
		setCredBusyMode(mode);
		setCredError(null);
		try {
			const result = await gitApi.createPrCredential(
				props.repo,
				props.number,
				mode,
			);
			if (result.error || !result.data) {
				setCredError(detailOf(result.error));
				return;
			}
			setCredential(result.data);
		} catch {
			setCredError("Could not mint Git credential.");
		} finally {
			setCredBusyMode(null);
		}
	}

	function copyText(key: string, text: string) {
		if (typeof navigator === "undefined") return;
		void navigator.clipboard?.writeText(text).then(() => {
			setCopiedCmd(key);
			setTimeout(() => setCopiedCmd(null), 1800);
		});
	}

	if (loading && !pr) {
		return <Spinner label="Loading pull request" />;
	}

	if (error || !pr) {
		return (
			<Notice error>
				{error ?? "Pull request not found."}{" "}
				<Button size="small" onClick={() => void loadAll()}>
					Retry
				</Button>
			</Notice>
		);
	}

	const badge = prStatusBadge(pr);
	const fileCount = changes?.files.length ?? 0;
	const commitCount = changes?.commits.length ?? 0;

	return (
		<div className="git-section">
			<div className="spread">
				<div className="inline" style={{ flexWrap: "wrap" }}>
					<Tag tone={badge.tone}>{badge.label}</Tag>
					<h1 style={{ fontSize: "var(--title-size)", margin: 0 }}>
						{pr.title}
					</h1>
					<span className="code">#{pr.number}</span>
				</div>
				<div className="inline">
					<Button size="small" variant="ghost" onClick={refreshAll}>
						Refresh
					</Button>
					{canEdit && pr.status === "open" && !editing && (
						<Button size="small" onClick={startEditing}>
							Edit
						</Button>
					)}
					{canEdit && pr.status === "open" && (
						<Button
							size="small"
							loading={stateMutation.pending}
							onClick={toggleDraft}
						>
							{pr.draft ? "Ready for review" : "Convert to draft"}
						</Button>
					)}
					{canEdit && pr.status === "open" && (
						<Button
							size="small"
							variant="danger"
							loading={stateMutation.pending}
							onClick={closePr}
						>
							Close PR
						</Button>
					)}
				</div>
			</div>

			{stateMutation.error && (
				<Notice error>{stateMutation.error}</Notice>
			)}

			{editing && (
				<Card title="Edit pull request">
					<form className="editor" onSubmit={saveEdit}>
						<Field
							label="Title"
							required
							maxLength={200}
							value={editTitle}
							onInput={setEditTitle}
						/>
						<Field label="Description">
							{(control) => (
								<TextArea
									{...control}
									rows={5}
									maxLength={20_000}
									value={editBody}
									onChange={(event) =>
										setEditBody(event.currentTarget.value)
									}
								/>
							)}
						</Field>
						{editMutation.error && (
							<Notice error>{editMutation.error}</Notice>
						)}
						<div className="actions">
							<Button
								type="submit"
								variant="primary"
								loading={editMutation.pending}
							>
								Save
							</Button>
							<Button
								variant="ghost"
								disabled={editMutation.pending}
								onClick={() => setEditing(false)}
							>
								Cancel
							</Button>
						</div>
					</form>
				</Card>
			)}

			<div
				className="git-subtabs"
				role="group"
				aria-label="Pull request sections"
			>
				<button
					type="button"
					className="git-subtab"
					aria-pressed={subTab === "conversation" ? "true" : "false"}
					onClick={() => setSubTab("conversation")}
				>
					Conversation
					<Tag>{comments.length}</Tag>
				</button>
				<button
					type="button"
					className="git-subtab"
					aria-pressed={subTab === "commits" ? "true" : "false"}
					onClick={() => setSubTab("commits")}
				>
					Commits
					<Tag>{commitCount}</Tag>
				</button>
				<button
					type="button"
					className="git-subtab"
					aria-pressed={subTab === "files" ? "true" : "false"}
					onClick={() => setSubTab("files")}
				>
					Files changed
					<Tag>{fileCount}</Tag>
				</button>
			</div>

			{subTab === "files" ? (
				<PrFilesSection
					repo={props.repo}
					number={props.number}
					changes={changes}
				/>
			) : subTab === "commits" ? (
				<PrCommitsSection repo={props.repo} changes={changes} />
			) : (
				<div className="detail-grid">
					<div className="stack">
						{readiness && (
							<ReadinessCard readiness={readiness} pr={pr} />
						)}

						<Card
							title="Description"
							detail={
								<span className="inline">
									<Avatar id={pr.authorId} />
									<span>{nameOf(pr.authorId)}</span>
									<Time at={pr.createdAt} />
								</span>
							}
						>
							{pr.body ? (
								<p className="description">{pr.body}</p>
							) : (
								<p className="quiet">
									No description provided.
								</p>
							)}
						</Card>

						<Card
							title="Comments"
							detail={<Tag>{comments.length}</Tag>}
						>
							<div className="stack">
								{comments.length === 0 ? (
									<p className="quiet">No comments yet.</p>
								) : (
									comments.map((comment) => (
										<article
											key={comment.id}
											className="comment"
										>
											<div className="inline">
												<Avatar id={comment.authorId} />
												<strong>
													{nameOf(comment.authorId)}
												</strong>
												<Time at={comment.createdAt} />
												<span className="quiet">
													{comment.via}
												</span>
											</div>
											<p className="description">
												{comment.body}
											</p>
										</article>
									))
								)}
								{canWrite && (
									<form
										className="stack"
										onSubmit={postComment}
									>
										<TextArea
											aria-label="Pull request comment"
											placeholder="Leave a comment…"
											rows={3}
											maxLength={20_000}
											value={commentDraft}
											disabled={commentMutation.pending}
											onChange={(event) =>
												setCommentDraft(
													event.currentTarget.value,
												)
											}
											required
										/>
										{commentMutation.error && (
											<Notice error>
												{commentMutation.error}
											</Notice>
										)}
										<div className="actions">
											<Button
												type="submit"
												loading={
													commentMutation.pending
												}
												disabled={!commentDraft.trim()}
											>
												Comment
											</Button>
										</div>
									</form>
								)}
							</div>
						</Card>

						<Card
							title="Timeline"
							detail={<Tag>{events.length}</Tag>}
						>
							<div className="stack">
								{events.length === 0 ? (
									<p className="quiet">No events yet.</p>
								) : (
									events.map((event) => (
										<div
											key={event.id}
											className="flow event"
										>
											<Avatar id={event.actorId} />
											<span>
												<strong>
													{event.actorId
														? nameOf(event.actorId)
														: "System"}
												</strong>{" "}
												{eventSummary(event)}
											</span>
											{event.via && (
												<span className="quiet">
													{event.via}
												</span>
											)}
											<Time at={event.createdAt} />
										</div>
									))
								)}
							</div>
						</Card>
					</div>

					<aside className="stack">
						<Card title="Details">
							<div className="git-kv">
								<span className="git-kv-label">Author</span>
								<span className="inline">
									<Avatar id={pr.authorId} />
									<span>{nameOf(pr.authorId)}</span>
								</span>
								<span className="git-kv-label">Base</span>
								<span className="code">
									{pr.baseBranch}@{shortSha(pr.baseCommit)}
								</span>
								<span className="git-kv-label">PR ref</span>
								<span className="code">{pr.ref}</span>
								<span className="git-kv-label">Head</span>
								<span className="code">
									{pr.head ? shortSha(pr.head) : "None yet"}
								</span>
								<span className="git-kv-label">Updated</span>
								<Time at={pr.updatedAt} />
								{pr.mergedAt && (
									<>
										<span className="git-kv-label">
											Merged
										</span>
										<Time at={pr.mergedAt} />
									</>
								)}
								{pr.closedAt && (
									<>
										<span className="git-kv-label">
											Closed
										</span>
										<Time at={pr.closedAt} />
									</>
								)}
							</div>
						</Card>

						<Card
							title="Reviews"
							detail={
								readiness && (
									<span>
										{readiness.approvals} /{" "}
										{readiness.requiredApprovals} approvals
									</span>
								)
							}
						>
							<div className="stack">
								{reviews.length === 0 ? (
									<p className="quiet">No reviews yet.</p>
								) : (
									reviews.map((review) => (
										<article
											key={review.id}
											className="comment"
										>
											<div className="spread">
												<span className="inline">
													<Avatar
														id={review.authorId}
													/>
													<strong>
														{nameOf(
															review.authorId,
														)}
													</strong>
												</span>
												<span className="inline">
													<Tag
														tone={
															review.verdict ===
															"approve"
																? "success"
																: "danger"
														}
													>
														{review.verdict ===
														"approve"
															? "Approved"
															: "Changes requested"}
													</Tag>
													<Tag
														tone={
															review.current
																? "info"
																: "neutral"
														}
													>
														{review.current
															? "Current"
															: "Outdated"}
													</Tag>
												</span>
											</div>
											<div
												className="git-row-meta"
												style={{ marginTop: "4px" }}
											>
												<span className="code">
													{shortSha(review.head)}
												</span>
												<Time at={review.createdAt} />
											</div>
											{review.body && (
												<p className="description">
													{review.body}
												</p>
											)}
										</article>
									))
								)}

								{canWrite && pr.status === "open" && (
									<form
										className="stack"
										onSubmit={(e) => void submitReview(e)}
									>
										{!pr.head ? (
											<Notice>
												Push at least one commit to{" "}
												<span className="code">
													{pr.ref}
												</span>{" "}
												before submitting a head-pinned
												review.
											</Notice>
										) : (
											<>
												<div className="muted">
													Pinned to head{" "}
													<span className="code">
														{shortSha(pr.head)}
													</span>
												</div>
												<select
													aria-label="Review verdict"
													value={reviewVerdict}
													disabled={reviewBusy}
													onChange={(event) =>
														setReviewVerdict(
															event.currentTarget
																.value as ReviewVerdict,
														)
													}
												>
													<option value="approve">
														Approve
													</option>
													<option value="request-changes">
														Request changes
													</option>
												</select>
												<TextArea
													aria-label="Review comment"
													placeholder="Optional review note…"
													rows={2}
													maxLength={20_000}
													value={reviewBody}
													disabled={reviewBusy}
													onChange={(event) =>
														setReviewBody(
															event.currentTarget
																.value,
														)
													}
												/>
												{reviewError && (
													<Notice error>
														<div>
															{reviewError.status ===
																409 && (
																<strong>
																	Stale
																	head:{" "}
																</strong>
															)}
															{reviewError.status ===
																403 && (
																<strong>
																	Review
																	forbidden:{" "}
																</strong>
															)}
															{
																reviewError.message
															}
														</div>
														{reviewError.status ===
															409 && (
															<div
																style={{
																	marginTop:
																		"6px",
																}}
															>
																<Button
																	size="small"
																	onClick={
																		refreshAll
																	}
																>
																	Reload
																	latest head
																</Button>
															</div>
														)}
													</Notice>
												)}
												<div className="actions">
													<Button
														type="submit"
														variant="primary"
														loading={reviewBusy}
													>
														Submit review
													</Button>
												</div>
											</>
										)}
									</form>
								)}
							</div>
						</Card>

						<Card title="Git credentials">
							<div className="stack">
								<p className="muted">
									Mint a short-lived credential scoped to this
									pull request ({pr.ref}).
								</p>
								<div className="inline">
									<Button
										size="small"
										loading={credBusyMode === "read"}
										disabled={credBusyMode !== null}
										onClick={() =>
											void mintCredential("read")
										}
									>
										Fetch token (read)
									</Button>
									{canWrite && pr.status === "open" && (
										<Button
											size="small"
											variant="primary"
											loading={credBusyMode === "write"}
											disabled={credBusyMode !== null}
											onClick={() =>
												void mintCredential("write")
											}
										>
											Push token (write)
										</Button>
									)}
								</div>
								{credError && (
									<Notice error>{credError}</Notice>
								)}
								{credential && (
									<CredentialBox
										credential={credential}
										copiedCmd={copiedCmd}
										onCopy={copyText}
									/>
								)}
							</div>
						</Card>
					</aside>
				</div>
			)}
		</div>
	);
}

function ReadinessCard(props: { readiness: PrReadiness; pr: PullRequest }) {
	const { readiness } = props;
	return (
		<Card
			title="Merge readiness"
			detail={
				<Tag tone={readiness.state === "ready" ? "success" : "warning"}>
					{readiness.state === "ready" ? "Ready" : "Blocked"}
				</Tag>
			}
		>
			<div className="stack">
				{readiness.state === "ready" ? (
					<Notice>
						All required checks and approvals ({readiness.approvals}
						/{readiness.requiredApprovals}) are satisfied for{" "}
						<span className="code">{shortSha(readiness.head)}</span>
						.
					</Notice>
				) : (
					<div className="stack">
						{readiness.reasons.map((item) => (
							<Notice
								key={`${item.reason}:${item.detail}`}
								tone="warning"
								error={
									item.reason === "checks-failing" ||
									item.reason === "changes-requested"
								}
							>
								<strong>{item.reason}:</strong> {item.detail}
							</Notice>
						))}
					</div>
				)}

				{readiness.behindMain && (
					<Notice tone="warning">
						This pull request is behind{" "}
						<span className="code">{props.pr.baseBranch}</span>.
					</Notice>
				)}

				<div className="git-row-meta">
					<span>
						Approvals:{" "}
						<strong>
							{readiness.approvals} /{" "}
							{readiness.requiredApprovals}
						</strong>
					</span>
					{readiness.changesRequested > 0 && (
						<Tag tone="danger">
							{readiness.changesRequested} changes requested
						</Tag>
					)}
				</div>

				{readiness.checks.length > 0 && (
					<div className="stack">
						<span className="muted">Checks</span>
						{readiness.checks.map((check) => (
							<div key={check.context} className="spread">
								<span className="inline">
									<Status tone={checkTone(check.state)}>
										<span className="code">
											{check.context}
										</span>
									</Status>
									{check.required && <Tag>required</Tag>}
								</span>
								<span className="inline">
									<span className="muted">
										{check.state ?? "not reported"}
									</span>
									{check.url && (
										<a
											className="text-link muted"
											href={check.url}
											target="_blank"
											rel="noreferrer"
										>
											Details
										</a>
									)}
								</span>
							</div>
						))}
					</div>
				)}
			</div>
		</Card>
	);
}

function CredentialBox(props: {
	credential: PrCredential;
	copiedCmd: string | null;
	onCopy: (key: string, text: string) => void;
}) {
	const { credential } = props;
	const authedRemote = useMemo(() => {
		try {
			const url = new URL(credential.remote);
			url.username = "x-access-token";
			url.password = credential.token;
			return url.toString();
		} catch {
			return credential.remote;
		}
	}, [credential.remote, credential.token]);

	const command =
		credential.mode === "write"
			? `git push "${authedRemote}" HEAD:${credential.ref}`
			: `git fetch "${authedRemote}" ${credential.ref}`;

	return (
		<div className="stack">
			<div className="spread">
				<Tag tone={credential.mode === "write" ? "warning" : "info"}>
					{credential.mode} credential
				</Tag>
				<span
					className="quiet"
					title={formatFullDateTime(credential.expiresAt)}
				>
					Expires <Time at={credential.expiresAt} />
				</span>
			</div>
			<pre className="git-pre">{command}</pre>
			<div className="inline">
				<Button
					size="small"
					onClick={() => props.onCopy("cmd", command)}
				>
					<Icon name="copy" />
					{props.copiedCmd === "cmd"
						? "Copied command"
						: "Copy command"}
				</Button>
				<Button
					size="small"
					variant="ghost"
					onClick={() => props.onCopy("token", credential.token)}
				>
					{props.copiedCmd === "token"
						? "Copied token"
						: "Copy token"}
				</Button>
			</div>
		</div>
	);
}

function PrCommitsSection(props: { repo: string; changes: PrChanges | null }) {
	if (!props.changes || props.changes.commits.length === 0) {
		return (
			<Notice>
				No commits pushed to this pull request yet. Mint a write
				credential to push to its PR ref.
			</Notice>
		);
	}
	return (
		<Card flush title={`Commits (${props.changes.commits.length})`}>
			<div className="git-list">
				{props.changes.commits.map((commit) => (
					<div key={commit.hash} className="git-row">
						<div className="git-row-main">
							<Link
								className="git-row-title"
								to={`/repos/${encodeURIComponent(props.repo)}/commits/${commit.hash}`}
							>
								{firstLine(commit.message)}
							</Link>
							<div className="git-row-meta">
								<span>{commit.authorName}</span>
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
	);
}

function PrFilesSection(props: {
	repo: string;
	number: number;
	changes: PrChanges | null;
}) {
	const gitApi = useGitApi();
	const [loadedFiles, setLoadedFiles] = useState<
		Record<string, { loading: boolean; data?: PrFile; error?: string }>
	>({});

	// Use @cloudflare/artifacts/react `useCompareCommits` when both base and head SHAs exist
	const compare = useCompareCommits({
		repo: props.repo,
		base: props.changes?.base,
		head: props.changes?.head ?? undefined,
		enabled: Boolean(props.changes?.base && props.changes?.head),
	});

	const loadFileDiff = useCallback(
		async (path: string) => {
			setLoadedFiles((prev) => ({
				...prev,
				[path]: { loading: true },
			}));
			try {
				const { data, error } = await gitApi.getPrFile(
					props.repo,
					props.number,
					path,
				);
				if (data) {
					setLoadedFiles((prev) => ({
						...prev,
						[path]: { loading: false, data },
					}));
				} else {
					setLoadedFiles((prev) => ({
						...prev,
						[path]: { loading: false, error: detailOf(error) },
					}));
				}
			} catch {
				setLoadedFiles((prev) => ({
					...prev,
					[path]: {
						loading: false,
						error: "Could not load file diff.",
					},
				}));
			}
		},
		[gitApi, props.repo, props.number],
	);

	if (!props.changes || !props.changes.head) {
		return (
			<Notice>
				No commits or changed files in this pull request yet.
			</Notice>
		);
	}

	if (compare.data && compare.data.files.length > 0) {
		return (
			<div className="stack">
				<div className="spread">
					<span className="muted">
						{compare.data.stats.filesChanged}{" "}
						{compare.data.stats.filesChanged === 1
							? "file"
							: "files"}{" "}
						changed
						{compare.data.truncated &&
							` (${compare.data.omittedFiles} more omitted)`}
					</span>
					<span className="inline">
						<span className="git-stat-add">
							+{compare.data.stats.additions}
						</span>
						<span className="git-stat-del">
							-{compare.data.stats.deletions}
						</span>
					</span>
				</div>
				{compare.data.files.map((file) => (
					<ArtifactFileDiffCard key={file.path} file={file} />
				))}
			</div>
		);
	}

	if (compare.isLoading && props.changes.files.length === 0) {
		return <Spinner label="Computing pull request diff" />;
	}

	if (props.changes.files.length === 0) {
		return <Notice>No file changes compared to base.</Notice>;
	}

	return (
		<div className="stack">
			{props.changes.truncated && (
				<Notice tone="warning">
					File list was truncated because this pull request touches
					many files.
				</Notice>
			)}
			{props.changes.files.map((file) => {
				const state = loadedFiles[file.path];
				return (
					<Card
						key={file.path}
						flush
						title={
							<span className="inline">
								<Tag tone={fileStatusTone(file.status)}>
									{file.status}
								</Tag>
								<span className="code">{file.path}</span>
							</span>
						}
						detail={
							!state?.data && (
								<Button
									size="small"
									loading={state?.loading}
									onClick={() => void loadFileDiff(file.path)}
								>
									Load diff
								</Button>
							)
						}
					>
						{state?.error && (
							<div className="ui-card-body ui-card-body-alone">
								<Notice error>{state.error}</Notice>
							</div>
						)}
						{state?.data && (
							<TextPairDiff
								oldText={state.data.oldText}
								newText={state.data.newText}
								binary={state.data.binary}
								tooLarge={state.data.tooLarge}
							/>
						)}
					</Card>
				);
			})}
		</div>
	);
}
