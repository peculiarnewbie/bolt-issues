import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import { useRefs } from "@cloudflare/artifacts/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Avatar, Icon, Time } from "../components/chrome";
import { useDirectory, useMutation } from "../hooks";
import { Link, useNavigate } from "../router";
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
} from "../ui";
import type { PrStatus, PullRequest } from "./api";
import { shortSha } from "./diff";
import { useGitApi } from "./provider";
import { RepoLayout } from "./repo-layout";

export function prStatusBadge(pr: Pick<PullRequest, "status" | "draft">): {
	label: string;
	tone: Tone;
} {
	if (pr.status === "merged") return { label: "Merged", tone: "info" };
	if (pr.status === "closed") return { label: "Closed", tone: "danger" };
	if (pr.draft) return { label: "Draft", tone: "neutral" };
	return { label: "Open", tone: "success" };
}

export function PullsPage(props: {
	repo: string;
	me: Me;
	search: URLSearchParams;
}) {
	const gitApi = useGitApi();
	const { nameOf } = useDirectory();
	const canWrite = props.me.permissions.includes("repos.write");

	const initialStatus = props.search.get("status");
	const [status, setStatus] = useState<PrStatus | "all">(
		initialStatus === "merged" ||
			initialStatus === "closed" ||
			initialStatus === "all"
			? initialStatus
			: "open",
	);
	const [draftFilter, setDraftFilter] = useState<"all" | "ready" | "draft">(
		"all",
	);
	const [pulls, setPulls] = useState<PullRequest[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [creating, setCreating] = useState(false);

	const loadPulls = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const { data, error: apiError } = await gitApi.listPullRequests(
				props.repo,
				{
					status: status === "all" ? undefined : status,
					draft:
						draftFilter === "all"
							? undefined
							: draftFilter === "draft",
				},
			);
			if (data) {
				setPulls(data.pulls);
			} else {
				setError(detailOf(apiError));
			}
		} catch {
			setError("Could not load pull requests.");
		} finally {
			setLoading(false);
		}
	}, [gitApi, props.repo, status, draftFilter]);

	useEffect(() => {
		void loadPulls();
	}, [loadPulls]);

	return (
		<RepoLayout
			repo={props.repo}
			tab="pulls"
			actions={
				canWrite && (
					<Button
						size="small"
						variant="primary"
						onClick={() => setCreating(true)}
					>
						<Icon name="plus" />
						New pull request
					</Button>
				)
			}
		>
			{({ overview, reloadOverview }) => (
				<div className="git-section">
					<div className="git-toolbar">
						<div
							className="switcher"
							role="group"
							aria-label="Pull request status"
						>
							{(["open", "merged", "closed", "all"] as const).map(
								(option) => (
									<button
										key={option}
										type="button"
										aria-pressed={
											status === option ? "true" : "false"
										}
										onClick={() => setStatus(option)}
									>
										{option[0]!.toUpperCase() +
											option.slice(1)}
									</button>
								),
							)}
						</div>

						<select
							aria-label="Filter by draft state"
							value={draftFilter}
							onChange={(event) =>
								setDraftFilter(
									event.currentTarget.value as
										"all" | "ready" | "draft",
								)
							}
						>
							<option value="all">All pull requests</option>
							<option value="ready">Ready for review</option>
							<option value="draft">Drafts only</option>
						</select>
					</div>

					{error ? (
						<Notice error>
							{error}{" "}
							<Button
								size="small"
								onClick={() => void loadPulls()}
							>
								Retry
							</Button>
						</Notice>
					) : loading && !pulls ? (
						<Spinner label="Loading pull requests" />
					) : !pulls || pulls.length === 0 ? (
						<Empty title="No pull requests found">
							{status === "open"
								? "Open a pull request to start a code review and mint scoped push credentials."
								: "No pull requests match the selected filters."}
							{canWrite && status === "open" && (
								<Button
									variant="primary"
									onClick={() => setCreating(true)}
								>
									New pull request
								</Button>
							)}
						</Empty>
					) : (
						<Card flush>
							<div className="git-list">
								{pulls.map((pr) => {
									const badge = prStatusBadge(pr);
									return (
										<div
											key={pr.number}
											className="git-row"
										>
											<div className="git-row-main">
												<div className="inline">
													<Tag tone={badge.tone}>
														{badge.label}
													</Tag>
													<Link
														className="git-row-title"
														to={`/repos/${encodeURIComponent(props.repo)}/pulls/${pr.number}`}
													>
														{pr.title}
													</Link>
												</div>
												<div className="git-row-meta">
													<span className="code">
														#{pr.number}
													</span>
													<span className="inline">
														<Avatar
															id={pr.authorId}
														/>
														<span>
															{nameOf(
																pr.authorId,
															)}
														</span>
													</span>
													<span>
														into{" "}
														<span className="code">
															{pr.baseBranch}
														</span>
													</span>
													<span>
														head{" "}
														<span className="code">
															{pr.head
																? shortSha(
																		pr.head,
																	)
																: "none"}
														</span>
													</span>
													<Time at={pr.updatedAt} />
												</div>
											</div>
										</div>
									);
								})}
							</div>
						</Card>
					)}

					{creating && (
						<CreatePrDialog
							repo={props.repo}
							defaultBranch={overview?.defaultBranch ?? "main"}
							onDismiss={() => setCreating(false)}
							onCreated={() => {
								reloadOverview();
								void loadPulls();
							}}
						/>
					)}
				</div>
			)}
		</RepoLayout>
	);
}

function CreatePrDialog(props: {
	repo: string;
	defaultBranch: string;
	onDismiss: () => void;
	onCreated: () => void;
}) {
	const gitApi = useGitApi();
	const navigate = useNavigate();
	const mutation = useMutation();
	const refs = useRefs({ repo: props.repo });

	const [baseBranch, setBaseBranch] = useState(props.defaultBranch);
	const [draft, setDraft] = useState(false);

	useEffect(() => {
		if (refs.data?.defaultBranch) {
			setBaseBranch(refs.data.defaultBranch);
		}
	}, [refs.data?.defaultBranch]);

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const title = String(form.get("title") ?? "").trim();
		const body = String(form.get("body") ?? "").trim();
		const input = {
			title,
			...(body ? { body } : {}),
			draft,
			...(baseBranch ? { baseBranch } : {}),
		};
		void mutation.run(input, async (opts) => {
			const created = saved(
				await gitApi.createPullRequest(props.repo, input, opts),
			);
			props.onCreated();
			props.onDismiss();
			navigate(
				`/repos/${encodeURIComponent(props.repo)}/pulls/${created.number}`,
			);
		});
	}

	const branchOptions = refs.data?.branches ?? [];

	return (
		<Dialog
			title="New pull request"
			busy={mutation.pending}
			onDismiss={props.onDismiss}
		>
			<form className="editor" onSubmit={submit}>
				<Field
					label="Title"
					name="title"
					autoFocus
					required
					maxLength={200}
					placeholder="Add pagination to commit history"
				/>
				<Field label="Description">
					{(control) => (
						<TextArea
							{...control}
							name="body"
							rows={5}
							maxLength={20_000}
							placeholder="Summarize the changes and how to verify them."
						/>
					)}
				</Field>
				<Field label="Base branch">
					{(control) =>
						branchOptions.length > 0 ? (
							<select
								{...control}
								value={baseBranch}
								onChange={(event) =>
									setBaseBranch(event.currentTarget.value)
								}
							>
								{branchOptions.map((branch) => (
									<option
										key={branch.name}
										value={branch.name}
									>
										{branch.name}
									</option>
								))}
							</select>
						) : (
							<input
								{...control}
								className="ui-input"
								value={baseBranch}
								onChange={(event) =>
									setBaseBranch(event.currentTarget.value)
								}
								maxLength={100}
							/>
						)
					}
				</Field>
				<label className="check-line">
					<input
						type="checkbox"
						checked={draft}
						onChange={(event) =>
							setDraft(event.currentTarget.checked)
						}
					/>
					<span>Create as draft pull request</span>
				</label>
				{mutation.error && <Notice error>{mutation.error}</Notice>}
				<div className="actions">
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending}
					>
						Open pull request
					</Button>
					<Button
						variant="ghost"
						disabled={mutation.pending}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
