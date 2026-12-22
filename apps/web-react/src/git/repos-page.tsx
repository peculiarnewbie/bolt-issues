import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import { useInvalidateArtifacts, useRepos } from "@cloudflare/artifacts/react";
import {
	useCallback,
	useEffect,
	useMemo,
	useState,
	type FormEvent,
} from "react";
import { Icon, Time, ToggleNavigation } from "../components/chrome";
import { useMutation } from "../hooks";
import { Link, useNavigate } from "../router";
import {
	Button,
	Card,
	Dialog,
	Empty,
	Field,
	Notice,
	PageBar,
	SearchField,
	Spinner,
	Tag,
} from "../ui";
import {
	NEW_REPO_NAME_PATTERN,
	type PrInbox,
	type PullRequest,
	type RepoOverview,
} from "./api";
import { shortSha } from "./diff";
import "./git.css";
import { useGitApi } from "./provider";

export function ReposPage(props: { me: Me }) {
	const gitApi = useGitApi();
	const invalidateArtifacts = useInvalidateArtifacts();
	const artifactsRepos = useRepos({ limit: 200 });

	const [repos, setRepos] = useState<RepoOverview[] | null>(null);
	const [reposError, setReposError] = useState<string | null>(null);
	const [inbox, setInbox] = useState<PrInbox | null>(null);
	const [inboxError, setInboxError] = useState<string | null>(null);
	const [search, setSearch] = useState("");
	const [creating, setCreating] = useState(false);

	const canAdmin = props.me.permissions.includes("repos.admin");

	const loadAll = useCallback(async () => {
		setReposError(null);
		setInboxError(null);
		const [repoRes, inboxRes] = await Promise.all([
			gitApi.listRepos().catch(() => null),
			gitApi.getPrInbox().catch(() => null),
		]);
		if (repoRes?.data) {
			setRepos(repoRes.data.repos);
		} else {
			setReposError(
				repoRes
					? detailOf(repoRes.error)
					: "Could not load repositories.",
			);
		}
		if (inboxRes?.data) {
			setInbox(inboxRes.data);
		} else {
			setInboxError(
				inboxRes
					? detailOf(inboxRes.error)
					: "Could not load pull request inbox.",
			);
		}
	}, [gitApi]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	// Merge D1 repo metadata with any extra status/last_push info from Artifacts SDK.
	const artifactStatusByName = useMemo(() => {
		const map = new Map<
			string,
			{ status?: string | undefined; lastPushAt?: string | null }
		>();
		for (const item of artifactsRepos.data?.items ?? []) {
			map.set(item.name, {
				status: item.status,
				lastPushAt: item.last_push_at,
			});
		}
		return map;
	}, [artifactsRepos.data]);

	const filteredRepos = useMemo(() => {
		if (!repos) return null;
		const q = search.trim().toLowerCase();
		if (!q) return repos;
		return repos.filter(
			(repo) =>
				repo.name.toLowerCase().includes(q) ||
				repo.description.toLowerCase().includes(q),
		);
	}, [repos, search]);

	return (
		<main className="panel">
			<PageBar
				title="Repositories"
				parent={
					<span className="show-navigation">
						<ToggleNavigation />
					</span>
				}
				meta={
					repos && (
						<span className="muted">
							{repos.length}{" "}
							{repos.length === 1 ? "repository" : "repositories"}
						</span>
					)
				}
			>
				<SearchField
					label="Filter repositories"
					value={search}
					onInput={setSearch}
				/>
				{canAdmin && (
					<Button
						size="small"
						variant="primary"
						onClick={() => setCreating(true)}
					>
						<Icon name="plus" />
						New repository
					</Button>
				)}
			</PageBar>

			<div className="page-body">
				<div className="git-section">
					{inboxError ? (
						<Notice error>{inboxError}</Notice>
					) : (
						inbox &&
						(inbox.reviewNeeded.length > 0 ||
							inbox.authored.length > 0) && (
							<div className="git-inbox-grid">
								<InboxCard
									title="Waiting for your review"
									emptyText="No pull requests waiting on your review."
									pulls={inbox.reviewNeeded}
								/>
								<InboxCard
									title="Your open pull requests"
									emptyText="You have no open pull requests."
									pulls={inbox.authored}
								/>
							</div>
						)
					)}

					{reposError ? (
						<Notice error>
							{reposError}{" "}
							<Button
								size="small"
								onClick={() => {
									void loadAll();
									artifactsRepos.refetch();
								}}
							>
								Retry
							</Button>
						</Notice>
					) : !filteredRepos ? (
						<Spinner label="Loading repositories" />
					) : filteredRepos.length === 0 ? (
						<Empty
							title={
								search.trim()
									? "No matching repositories"
									: "Create your first repository"
							}
						>
							{search.trim()
								? "Try a different search query."
								: canAdmin
									? "Create a Git repository hosted on Cloudflare Artifacts."
									: "Ask an administrator to create a repository."}
							{!search.trim() && canAdmin && (
								<Button
									variant="primary"
									onClick={() => setCreating(true)}
								>
									New repository
								</Button>
							)}
						</Empty>
					) : (
						<div className="table-scroll">
							<table
								className="data-table"
								aria-label="Repositories"
							>
								<thead>
									<tr>
										<th>Repository</th>
										<th>Branch</th>
										<th>Tip</th>
										<th>Open PRs</th>
										<th>Access</th>
										<th>Updated</th>
									</tr>
								</thead>
								<tbody>
									{filteredRepos.map((repo) => {
										const live = artifactStatusByName.get(
											repo.name,
										);
										const busyStatus =
											live?.status &&
											live.status !== "ready"
												? live.status
												: null;
										return (
											<tr key={repo.name}>
												<td>
													<Link
														className="team-link"
														to={`/repos/${encodeURIComponent(repo.name)}`}
													>
														<span className="inline">
															<strong>
																{repo.name}
															</strong>
															{busyStatus && (
																<Tag tone="warning">
																	{busyStatus}
																</Tag>
															)}
														</span>
														{repo.description && (
															<span className="muted">
																{
																	repo.description
																}
															</span>
														)}
													</Link>
												</td>
												<td>
													<span className="code">
														{repo.defaultBranch}
													</span>
												</td>
												<td>
													<span className="code">
														{shortSha(
															repo.mainCommit,
														)}
													</span>
												</td>
												<td>{repo.openPrs}</td>
												<td>
													<Tag>{repo.access}</Tag>
												</td>
												<td>
													<Time
														at={
															live?.lastPushAt ??
															repo.updatedAt
														}
													/>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</div>
			</div>

			{creating && (
				<CreateRepoDialog
					onDismiss={() => setCreating(false)}
					onCreated={() => {
						invalidateArtifacts();
						void loadAll();
					}}
				/>
			)}
		</main>
	);
}

function InboxCard(props: {
	title: string;
	emptyText: string;
	pulls: readonly PullRequest[];
}) {
	return (
		<Card
			flush
			title={props.title}
			detail={<Tag>{props.pulls.length}</Tag>}
		>
			{props.pulls.length === 0 ? (
				<div className="ui-card-body ui-card-body-alone">
					<span className="muted">{props.emptyText}</span>
				</div>
			) : (
				<div className="git-list">
					{props.pulls.map((pr) => (
						<div
							key={`${pr.repo}#${pr.number}`}
							className="git-row"
						>
							<div className="git-row-main">
								<Link
									className="git-row-title"
									to={`/repos/${encodeURIComponent(pr.repo)}/pulls/${pr.number}`}
								>
									{pr.title}
								</Link>
								<div className="git-row-meta">
									<span className="code">
										{pr.repo}#{pr.number}
									</span>
									{pr.draft && <Tag>Draft</Tag>}
									<span>→ {pr.baseBranch}</span>
									<Time at={pr.updatedAt} />
								</div>
							</div>
						</div>
					))}
				</div>
			)}
		</Card>
	);
}

function CreateRepoDialog(props: {
	onDismiss: () => void;
	onCreated: () => void;
}) {
	const gitApi = useGitApi();
	const navigate = useNavigate();
	const mutation = useMutation();

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const name = String(form.get("name") ?? "")
			.trim()
			.toLowerCase();
		const description = String(form.get("description") ?? "").trim();
		const defaultBranch = String(form.get("defaultBranch") ?? "").trim();
		const input = {
			name,
			...(description ? { description } : {}),
			...(defaultBranch ? { defaultBranch } : {}),
		};
		void mutation.run(input, async (opts) => {
			const created = saved(await gitApi.createRepo(input, opts));
			props.onCreated();
			props.onDismiss();
			navigate(`/repos/${encodeURIComponent(created.name)}`);
		});
	}

	return (
		<Dialog
			title="New repository"
			busy={mutation.pending}
			onDismiss={props.onDismiss}
		>
			<form className="editor" onSubmit={submit}>
				<Field
					label="Repository name"
					name="name"
					autoFocus
					required
					pattern={NEW_REPO_NAME_PATTERN}
					maxLength={40}
					placeholder="web"
					description="2 to 40 lowercase letters, digits, and hyphens."
				/>
				<Field
					label="Description"
					name="description"
					maxLength={500}
					placeholder="Web client and API"
				/>
				<Field
					label="Default branch"
					name="defaultBranch"
					defaultValue="main"
					maxLength={100}
				/>
				{mutation.error && <Notice error>{mutation.error}</Notice>}
				<div className="actions">
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending}
					>
						Create repository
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
