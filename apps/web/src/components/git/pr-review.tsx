import { createSignal, For, Show } from "solid-js";
import {
	Button,
	Card,
	Notice,
	Status,
	Tag,
	TextArea,
	type Tone,
} from "@bolt-issues/ui";
import {
	detailOf,
	gitApi,
	type CheckState,
	type PrCredential,
	type PrEvent,
	type PrReadiness,
	type PrReview,
	type ReviewVerdict,
} from "../../git-api";
import { nameOf } from "../../directory";
import { Icon } from "../chrome";
import {
	formatFullDate,
	formatPushCommands,
	formatRelativeTime,
	shortSha,
} from "./format";

const CHECK_LABEL: Record<CheckState, string> = {
	passing: "passed",
	failing: "failed",
	pending: "running",
};

const checkTone = (state: CheckState | null): Tone =>
	state === "passing"
		? "success"
		: state === "failing"
			? "danger"
			: "warning";

/** Merge readiness summary + head-pinned Approve / Request changes review form. */
export function ReadinessPanel(props: {
	readiness: PrReadiness;
	canReview: boolean;
	busy: boolean;
	reviewError: string | null;
	canMerge: boolean;
	merging: boolean;
	onMerge: (head: string) => void;
	onSubmitReview: (
		verdict: ReviewVerdict,
		head: string,
		body: string,
	) => Promise<boolean>;
}) {
	const [body, setBody] = createSignal("");
	const ready = () => props.readiness.state === "ready";

	const submit = async (verdict: ReviewVerdict) => {
		const head = props.readiness.head;
		if (!head) return;
		const ok = await props.onSubmitReview(verdict, head, body());
		if (ok) setBody("");
	};

	return (
		<Card
			title="Merge readiness"
			detail={
				<Status tone={ready() ? "success" : "warning"}>
					{ready() ? "Ready to merge" : "Blocked"}
				</Status>
			}
		>
			<div class="stack">
				<div class="flow">
					<span class="git-muted">
						Head{" "}
						<span class="git-mono">
							{shortSha(props.readiness.head)}
						</span>
					</span>
					<span class="git-muted">
						· {props.readiness.approvals} of{" "}
						{props.readiness.requiredApprovals}{" "}
						{props.readiness.requiredApprovals === 1
							? "approval"
							: "approvals"}
					</span>
					<Show when={props.readiness.changesRequested > 0}>
						<Tag tone="danger">
							{props.readiness.changesRequested} changes requested
						</Tag>
					</Show>
					<Show when={props.readiness.behindMain}>
						<Tag tone="warning">Behind base branch</Tag>
					</Show>
				</div>

				<Show when={props.readiness.reasons.length > 0}>
					<ul class="git-list">
						<For each={props.readiness.reasons}>
							{(reason) => (
								<li class="git-list-row">
									<span class="inline">
										<Tag tone="danger">{reason.reason}</Tag>
										<span>{reason.detail}</span>
									</span>
								</li>
							)}
						</For>
					</ul>
				</Show>

				<Show
					when={props.readiness.checks.length > 0}
					fallback={
						<p class="git-faint">
							No required checks configured on this repository.
						</p>
					}
				>
					<ul class="git-list">
						<For each={props.readiness.checks}>
							{(check) => (
								<li class="git-list-row">
									<span class="inline">
										<Tag tone={checkTone(check.state)}>
											{check.state === null
												? "not run"
												: CHECK_LABEL[check.state]}
										</Tag>
										<span class="git-mono">
											{check.context}
										</span>
										<Show when={check.required}>
											<span class="git-faint">
												required
											</span>
										</Show>
									</span>
									<Show when={check.url}>
										{(url) => (
											<a
												href={url()}
												target="_blank"
												rel="noreferrer"
												class="text-link muted"
											>
												Details ↗
											</a>
										)}
									</Show>
								</li>
							)}
						</For>
					</ul>
				</Show>

				<Show when={props.canMerge && ready() && props.readiness.head}>
					{(head) => (
						<div class="flow">
							<Button
								variant="primary"
								loading={props.merging}
								onClick={() => props.onMerge(head())}
							>
								Merge {shortSha(head())}
							</Button>
						</div>
					)}
				</Show>

				<Show when={props.canReview && props.readiness.head}>
					{(head) => (
						<div class="stack">
							<Show when={props.reviewError}>
								{(msg) => <Notice error>{msg()}</Notice>}
							</Show>
							<TextArea
								rows={3}
								aria-label="Review note"
								placeholder="Optional review note (explain what to change when requesting changes)"
								value={body()}
								onInput={(e) => setBody(e.currentTarget.value)}
							/>
							<div class="flow">
								<Button
									variant={
										props.canMerge && ready()
											? "secondary"
											: "primary"
									}
									loading={props.busy}
									onClick={() => void submit("approve")}
								>
									Approve {shortSha(head())}
								</Button>
								<Button
									variant="danger"
									loading={props.busy}
									onClick={() =>
										void submit("request-changes")
									}
								>
									Request changes
								</Button>
							</div>
						</div>
					)}
				</Show>
			</div>
		</Card>
	);
}

/** Submitted reviews, indicating whether each applies to the current head. */
export function ReviewList(props: { reviews: readonly PrReview[] }) {
	return (
		<Card
			title="Reviews"
			detail={
				<span>
					{props.reviews.length}{" "}
					{props.reviews.length === 1 ? "review" : "reviews"}
				</span>
			}
		>
			<div class="stack">
				<For each={props.reviews}>
					{(review) => (
						<div class="git-comment-box">
							<div class="flow">
								<Tag
									tone={
										!review.current
											? "neutral"
											: review.verdict === "approve"
												? "success"
												: "danger"
									}
								>
									{review.verdict === "approve"
										? "Approved"
										: "Changes requested"}
								</Tag>
								<strong>{nameOf(review.authorId)}</strong>
								<span class="git-faint">via {review.via}</span>
								<span
									class="git-faint"
									title={formatFullDate(review.createdAt)}
								>
									· {formatRelativeTime(review.createdAt)}
								</span>
								<span class="git-mono git-faint">
									· {shortSha(review.head)}
								</span>
								<Show when={!review.current}>
									<Tag>outdated head</Tag>
								</Show>
							</div>
							<Show when={review.body}>
								<p class="git-comment-body">{review.body}</p>
							</Show>
						</div>
					)}
				</For>
			</div>
		</Card>
	);
}

/** Chronological timeline of PR events. */
export function PrTimeline(props: { events: readonly PrEvent[] }) {
	return (
		<Card title="Timeline" flush>
			<ul class="git-list">
				<For each={props.events}>
					{(event) => (
						<li class="git-list-row">
							<div class="git-row-main">
								<div class="git-row-line">
									<Tag>{event.kind}</Tag>
									<span>{event.detail}</span>
									<Show when={event.head}>
										{(sha) => (
											<span class="git-mono git-faint">
												{shortSha(sha())}
											</span>
										)}
									</Show>
								</div>
								<span class="git-faint">
									{event.actorId
										? `${nameOf(event.actorId)}${event.via ? ` (${event.via})` : ""}`
										: "push credential"}{" "}
									·{" "}
									<span
										title={formatFullDate(event.createdAt)}
									>
										{formatRelativeTime(event.createdAt)}
									</span>
								</span>
							</div>
						</li>
					)}
				</For>
			</ul>
		</Card>
	);
}

/** Scoped short-lived read/write credential generator for fetching or pushing a PR. */
export function PrCredentialPanel(props: {
	repo: string;
	number: number;
	canPush: boolean;
	isOpen: boolean;
}) {
	const [cred, setCred] = createSignal<PrCredential | null>(null);
	const [busy, setBusy] = createSignal<"read" | "write" | null>(null);
	const [error, setError] = createSignal<string | null>(null);
	const [copied, setCopied] = createSignal(false);

	const mint = async (mode: "read" | "write") => {
		setBusy(mode);
		setError(null);
		setCopied(false);
		try {
			const { data, error: err } = await gitApi.createPrCredential(
				props.repo,
				props.number,
				mode,
			);
			if (data) setCred(data);
			else setError(detailOf(err));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const copyCommands = async () => {
		const current = cred();
		if (!current) return;
		try {
			await navigator.clipboard.writeText(formatPushCommands(current));
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		} catch {
			// Ignore clipboard failures.
		}
	};

	return (
		<Card
			title="Fetch & push credentials"
			detail={<span class="git-mono">refs/pr/{props.number}/head</span>}
		>
			<div class="stack">
				<p class="git-muted">
					Mint a short-lived Git credential scoped to this pull
					request. Write tokens push only to{" "}
					<span class="git-mono">refs/pr/{props.number}/head</span>.
				</p>
				<div class="flow">
					<Button
						size="small"
						loading={busy() === "read"}
						disabled={busy() !== null}
						onClick={() => void mint("read")}
					>
						Generate fetch credential
					</Button>
					<Show when={props.isOpen && props.canPush}>
						<Button
							size="small"
							variant="primary"
							loading={busy() === "write"}
							disabled={busy() !== null}
							onClick={() => void mint("write")}
						>
							Generate push credential
						</Button>
					</Show>
				</div>
				<Show when={error()}>
					{(msg) => <Notice error>{msg()}</Notice>}
				</Show>
				<Show when={cred()}>
					{(c) => (
						<div class="stack">
							<Notice tone="warning">
								Short-lived {c().mode} token — expires{" "}
								{formatFullDate(c().expiresAt)}. Treat it like a
								password.
							</Notice>
							<div class="git-code-block">
								<pre class="git-code-pre">
									{formatPushCommands(c())}
								</pre>
								<Button
									size="small"
									variant="ghost"
									onClick={copyCommands}
								>
									<Icon name={copied() ? "check" : "copy"} />
									{copied() ? "Copied" : "Copy"}
								</Button>
							</div>
						</div>
					)}
				</Show>
			</div>
		</Card>
	);
}
