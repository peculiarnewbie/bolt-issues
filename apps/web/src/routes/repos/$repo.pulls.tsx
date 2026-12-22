import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
	Button,
	Card,
	Dialog,
	Empty,
	Field,
	Notice,
	Spinner,
	Tag,
	TextArea,
	type Tone,
} from "@bolt-issues/ui";
import { Icon } from "../../components/chrome";
import { createMutation, saved } from "../../components/mutation";
import {
	formatFullDate,
	formatRelativeTime,
	shortSha,
	validatePullsSearch,
} from "../../components/git/format";
import { useRepoContext } from "../../components/git/repo-context";
import { nameOf } from "../../directory";
import {
	detailOf,
	gitApi,
	type PrStatus,
	type PullRequest,
} from "../../git-api";

export const Route = createFileRoute("/repos/$repo/pulls")({
	validateSearch: validatePullsSearch,
	component: RepoPullsPage,
});

const STATUS_FILTERS: readonly (PrStatus | "all")[] = [
	"open",
	"merged",
	"closed",
	"all",
];

const STATUS_LABEL: Record<PrStatus | "all", string> = {
	open: "Open",
	merged: "Merged",
	closed: "Closed",
	all: "All",
};

const STATUS_TONE: Record<PrStatus, Tone> = {
	open: "success",
	merged: "info",
	closed: "neutral",
};

function RepoPullsPage() {
	const ctx = useRepoContext();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();

	const statusFilter = () => search().status ?? "open";
	const draftFilter = () => search().draft;

	const [pulls, setPulls] = createSignal<PullRequest[] | null>(null);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);
	const [creating, setCreating] = createSignal(false);

	let seq = 0;

	const loadPulls = async (repo: string) => {
		const id = ++seq;
		setLoading(true);
		setError(null);
		try {
			const { data, error: err } = await gitApi.listPullRequests(repo);
			if (id !== seq) return;
			if (data) setPulls(data.pulls);
			else {
				setPulls(null);
				setError(detailOf(err));
			}
		} catch (cause) {
			if (id !== seq) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (id === seq) setLoading(false);
		}
	};

	createEffect(
		() => ctx.repo(),
		(repo) => {
			void loadPulls(repo);
		},
	);

	const countByStatus = (status: PrStatus | "all") => {
		const list = pulls() ?? [];
		if (status === "all") return list.length;
		return list.filter((pr) => pr.status === status).length;
	};

	const visiblePulls = createMemo(() => {
		const list = pulls() ?? [];
		return list.filter((pr) => {
			if (statusFilter() !== "all" && pr.status !== statusFilter()) {
				return false;
			}
			if (draftFilter() === "only" && !pr.draft) return false;
			if (draftFilter() === "ready" && pr.draft) return false;
			return true;
		});
	});

	return (
		<>
			<div class="git-toolbar">
				<div
					role="tablist"
					aria-label="Pull request status"
					class="git-segmented"
				>
					<For each={STATUS_FILTERS}>
						{(status) => (
							<button
								type="button"
								role="tab"
								aria-selected={
									statusFilter() === status ? "true" : "false"
								}
								data-active={
									statusFilter() === status
										? "true"
										: undefined
								}
								onClick={() =>
									void navigate({
										search: (prev) => ({
											...prev,
											status:
												status === "open"
													? undefined
													: status,
										}),
									})
								}
								class="git-segment-btn"
							>
								<span>{STATUS_LABEL[status]}</span>
								<Show when={pulls()}>
									<span class="git-segment-count">
										{countByStatus(status)}
									</span>
								</Show>
							</button>
						)}
					</For>
				</div>

				<div
					role="group"
					aria-label="Draft filter"
					class="git-segmented"
				>
					<button
						type="button"
						aria-pressed={!draftFilter() ? "true" : "false"}
						data-active={!draftFilter() ? "true" : undefined}
						onClick={() =>
							void navigate({
								search: (prev) => ({
									...prev,
									draft: undefined,
								}),
							})
						}
						class="git-segment-btn"
					>
						All
					</button>
					<button
						type="button"
						aria-pressed={
							draftFilter() === "ready" ? "true" : "false"
						}
						data-active={
							draftFilter() === "ready" ? "true" : undefined
						}
						onClick={() =>
							void navigate({
								search: (prev) => ({ ...prev, draft: "ready" }),
							})
						}
						class="git-segment-btn"
					>
						Ready
					</button>
					<button
						type="button"
						aria-pressed={
							draftFilter() === "only" ? "true" : "false"
						}
						data-active={
							draftFilter() === "only" ? "true" : undefined
						}
						onClick={() =>
							void navigate({
								search: (prev) => ({ ...prev, draft: "only" }),
							})
						}
						class="git-segment-btn"
					>
						Drafts
					</button>
				</div>

				<div class="git-toolbar-end">
					<Show when={ctx.canWrite()}>
						<Button
							size="small"
							variant="primary"
							onClick={() => setCreating(true)}
						>
							<Icon name="plus" />
							New pull request
						</Button>
					</Show>
				</div>
			</div>

			<div class="page-body">
				<div class="git-column">
					<Show when={error()}>
						{(msg) => (
							<Notice error>
								{msg()}{" "}
								<Button
									size="small"
									onClick={() => void loadPulls(ctx.repo())}
								>
									Retry
								</Button>
							</Notice>
						)}
					</Show>

					<Show
						when={!loading()}
						fallback={<Spinner label="Loading pull requests" />}
					>
						<Show
							when={visiblePulls().length > 0}
							fallback={
								<Empty title="No pull requests">
									{statusFilter() === "all" && !draftFilter()
										? "Open a pull request to propose and review changes."
										: "No pull requests match the current filter."}
									<Show when={ctx.canWrite()}>
										<Button
											variant="primary"
											onClick={() => setCreating(true)}
										>
											New pull request
										</Button>
									</Show>
								</Empty>
							}
						>
							<Card flush>
								<ul aria-label="Pull requests" class="git-list">
									<For each={visiblePulls()}>
										{(pr) => (
											<li class="git-list-row">
												<div class="git-row-main">
													<div class="git-row-line">
														<span class="git-mono git-faint">
															#{pr.number}
														</span>
														<Link
															to="/repos/$repo/pr/$number"
															params={{
																repo: pr.repo,
																number: String(
																	pr.number,
																),
															}}
															class="git-row-link"
														>
															{pr.title}
														</Link>
														<Tag
															tone={
																STATUS_TONE[
																	pr.status
																]
															}
														>
															{pr.status}
														</Tag>
														<Show
															when={
																pr.draft &&
																pr.status ===
																	"open"
															}
														>
															<Tag>draft</Tag>
														</Show>
													</div>
													<span class="git-faint">
														opened by{" "}
														<strong>
															{nameOf(
																pr.authorId,
															)}
														</strong>{" "}
														· {pr.ref} →{" "}
														{pr.baseBranch}
														<Show when={pr.head}>
															{(sha) => (
																<>
																	{" "}
																	·{" "}
																	<span class="git-mono">
																		{shortSha(
																			sha(),
																			8,
																		)}
																	</span>
																</>
															)}
														</Show>
													</span>
												</div>
												<div class="git-row-end">
													<span
														class="git-faint"
														title={formatFullDate(
															pr.updatedAt,
														)}
													>
														{formatRelativeTime(
															pr.updatedAt,
														)}
													</span>
												</div>
											</li>
										)}
									</For>
								</ul>
							</Card>
						</Show>
					</Show>
				</div>
			</div>

			<Show when={creating()}>
				<CreatePullRequestDialog
					repo={ctx.repo()}
					defaultBranch={ctx.overview()?.defaultBranch ?? "main"}
					onDismiss={() => setCreating(false)}
					onCreated={() => {
						void ctx.refreshOverview();
						void loadPulls(ctx.repo());
					}}
				/>
			</Show>
		</>
	);
}

function CreatePullRequestDialog(props: {
	repo: string;
	defaultBranch: string;
	onDismiss: () => void;
	onCreated: () => void;
}) {
	const navigate = useNavigate();
	const mutation = createMutation();
	const [draft, setDraft] = createSignal(false);

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const form = new FormData(event.target as HTMLFormElement);
		const title = String(form.get("title") ?? "").trim();
		const body = String(form.get("body") ?? "").trim();
		const baseBranch = String(form.get("baseBranch") ?? "").trim();
		const input = {
			title,
			...(body && { body }),
			draft: draft(),
			...(baseBranch && { baseBranch }),
		};
		void mutation.run(input, async (options) => {
			const pr = saved(
				await gitApi.createPullRequest(props.repo, input, options),
			);
			props.onCreated();
			props.onDismiss();
			await navigate({
				to: "/repos/$repo/pr/$number",
				params: { repo: pr.repo, number: String(pr.number) },
			});
		});
	};

	return (
		<Dialog
			title="New pull request"
			busy={mutation.pending()}
			onDismiss={props.onDismiss}
		>
			<form class="editor" onSubmit={submit}>
				<Field
					label="Title"
					name="title"
					autofocus
					required
					maxlength={200}
					placeholder="Fix build script handling"
				/>
				<Field
					label="Base branch"
					name="baseBranch"
					maxlength={100}
					placeholder={props.defaultBranch}
					description={`Defaults to ${props.defaultBranch}.`}
				/>
				<Field label="Description">
					{(control) => (
						<TextArea
							{...control}
							name="body"
							rows={5}
							maxlength={20000}
							placeholder="Describe what changed and why…"
						/>
					)}
				</Field>
				<label class="check-line">
					<input
						type="checkbox"
						checked={draft()}
						onChange={(e) => setDraft(e.currentTarget.checked)}
					/>
					<span>Open as draft</span>
				</label>
				<Show when={mutation.error()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending()}
					>
						Create pull request
					</Button>
					<Button
						variant="ghost"
						disabled={mutation.pending()}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
