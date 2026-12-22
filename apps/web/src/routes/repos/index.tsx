import "../../components/git/git.css";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
	Button,
	Card,
	Dialog,
	Empty,
	Field,
	Notice,
	Spinner,
	Tag,
} from "@bolt-issues/ui";
import { AppBar, Icon } from "../../components/chrome";
import { createMutation, saved } from "../../components/mutation";
import {
	formatFullDate,
	formatRelativeTime,
	NEW_REPO_NAME_RE,
	shortSha,
} from "../../components/git/format";
import { nameOf } from "../../directory";
import {
	detailOf,
	gitApi,
	type PrInbox,
	type PullRequest,
	type RepoOverview,
} from "../../git-api";
import { loadMeta, meta } from "../../meta";
import { me, requireSession } from "../../session";

export const Route = createFileRoute("/repos/")({
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: ReposDirectoryPage,
});

const ACCESS_LABEL = {
	maintainer: "Maintainer",
	writer: "Writer",
	reader: "Read-only",
} as const;

function ReposDirectoryPage() {
	const [repos, setRepos] = createSignal<RepoOverview[] | null>(null);
	const [reposError, setReposError] = createSignal<string | null>(null);
	const [inbox, setInbox] = createSignal<PrInbox | null>(null);
	const [inboxError, setInboxError] = createSignal<string | null>(null);
	const [creating, setCreating] = createSignal(false);

	const canRead = () => !!me()?.permissions.includes("repos.read");
	const canAdmin = () => !!me()?.permissions.includes("repos.admin");
	const gitAvailable = () => {
		const info = meta();
		return !info || info.modules.includes("git");
	};

	const loadAll = async () => {
		setReposError(null);
		setInboxError(null);
		const info = await loadMeta();
		if (info && !info.modules.includes("git")) {
			setRepos([]);
			setInbox({ authored: [], reviewNeeded: [] });
			return;
		}
		if (!canRead()) return;
		const [repoRes, inboxRes] = await Promise.all([
			gitApi.listRepos().catch((e) => ({
				data: null,
				error: { value: { detail: String(e) } },
				status: 0,
			})),
			gitApi.getPrInbox().catch((e) => ({
				data: null,
				error: { value: { detail: String(e) } },
				status: 0,
			})),
		]);
		if (repoRes.data) {
			setRepos(repoRes.data.repos);
		} else {
			setReposError(detailOf(repoRes.error));
		}
		if (inboxRes.data) {
			setInbox(inboxRes.data);
		} else {
			setInboxError(detailOf(inboxRes.error));
		}
	};

	createEffect(
		() => me()?.id,
		(id) => {
			if (id) void loadAll();
		},
	);

	const count = () => repos()?.length;

	return (
		<main class="panel">
			<AppBar
				title="Repos"
				meta={
					<Show when={count() != null}>
						<span class="muted">
							{count()}{" "}
							{count() === 1 ? "repository" : "repositories"}
						</span>
					</Show>
				}
			>
				<Show when={canAdmin() && gitAvailable()}>
					<Button
						size="small"
						variant="primary"
						onClick={() => setCreating(true)}
					>
						<Icon name="plus" />
						New repository
					</Button>
				</Show>
			</AppBar>

			<div class="page-body">
				<Show
					when={gitAvailable()}
					fallback={
						<Notice>
							Git hosting is not enabled on this deployment. Ask
							the operator to enable the git module and configure
							the ARTIFACTS binding.
						</Notice>
					}
				>
					<Show
						when={canRead()}
						fallback={
							<Notice error>
								You do not have permission to read repositories.
							</Notice>
						}
					>
						<div class="git-overview-layout">
							<div class="git-column">
								<InboxSection
									inbox={inbox()}
									error={inboxError()}
									onRetry={() => void loadAll()}
								/>
							</div>
							<div class="git-column">
								<ReposSection
									repos={repos()}
									error={reposError()}
									canAdmin={canAdmin()}
									onCreate={() => setCreating(true)}
									onRetry={() => void loadAll()}
								/>
							</div>
						</div>
					</Show>
				</Show>
			</div>

			<Show when={creating()}>
				<CreateRepoDialog
					onDismiss={() => setCreating(false)}
					onCreated={() => void loadAll()}
				/>
			</Show>
		</main>
	);
}

function InboxSection(props: {
	inbox: PrInbox | null;
	error: string | null;
	onRetry: () => void;
}) {
	const summary = () => {
		const data = props.inbox;
		if (!data) return null;
		const parts: string[] = [];
		if (data.reviewNeeded.length > 0) {
			parts.push(`${data.reviewNeeded.length} waiting for your review`);
		}
		if (data.authored.length > 0) {
			parts.push(
				`${data.authored.length} open pull ${data.authored.length === 1 ? "request" : "requests"}`,
			);
		}
		return parts.length > 0
			? parts.join(" · ")
			: "Nothing is waiting on you.";
	};

	return (
		<>
			<Show when={props.error}>
				{(err) => (
					<Notice error>
						{err()}{" "}
						<Button size="small" onClick={props.onRetry}>
							Retry
						</Button>
					</Notice>
				)}
			</Show>
			<Show when={summary()}>
				{(text) => <p class="git-muted">{text()}</p>}
			</Show>
			<Card
				title="Waiting for your review"
				flush
				detail={
					<Show when={props.inbox}>
						{(data) => <span>{data().reviewNeeded.length}</span>}
					</Show>
				}
			>
				<Show
					when={props.inbox}
					fallback={
						<div class="git-inset">
							<Spinner label="Loading pull requests" size={16} />
						</div>
					}
				>
					{(data) => (
						<PrInboxList
							items={data().reviewNeeded}
							empty="No pull requests are waiting for your review."
							showAuthor
						/>
					)}
				</Show>
			</Card>
			<Card
				title="Your open pull requests"
				flush
				detail={
					<Show when={props.inbox}>
						{(data) => <span>{data().authored.length}</span>}
					</Show>
				}
			>
				<Show
					when={props.inbox}
					fallback={
						<div class="git-inset">
							<Spinner
								label="Loading your pull requests"
								size={16}
							/>
						</div>
					}
				>
					{(data) => (
						<PrInboxList
							items={data().authored}
							empty="You have no open pull requests."
						/>
					)}
				</Show>
			</Card>
		</>
	);
}

function PrInboxList(props: {
	items: readonly PullRequest[];
	empty: string;
	showAuthor?: boolean;
}) {
	return (
		<Show
			when={props.items.length > 0}
			fallback={<div class="git-inset">{props.empty}</div>}
		>
			<ul class="git-list">
				<For each={props.items}>
					{(pr) => (
						<li class="git-list-row">
							<div class="git-row-main">
								<div class="git-row-line">
									<span class="git-mono git-faint">
										{pr.repo}#{pr.number}
									</span>
									<Link
										to="/repos/$repo/pr/$number"
										params={{
											repo: pr.repo,
											number: String(pr.number),
										}}
										class="git-row-link"
									>
										{pr.title}
									</Link>
									<Show when={pr.draft}>
										<Tag>Draft</Tag>
									</Show>
								</div>
								<span class="git-faint">
									<Show when={props.showAuthor}>
										{nameOf(pr.authorId)} ·{" "}
									</Show>
									{pr.baseBranch}
									<Show when={pr.head}>
										{(sha) => (
											<>
												{" "}
												·{" "}
												<span class="git-mono">
													{shortSha(sha(), 8)}
												</span>
											</>
										)}
									</Show>
								</span>
							</div>
							<span
								class="git-faint"
								title={formatFullDate(pr.updatedAt)}
							>
								{formatRelativeTime(pr.updatedAt)}
							</span>
						</li>
					)}
				</For>
			</ul>
		</Show>
	);
}

function ReposSection(props: {
	repos: readonly RepoOverview[] | null;
	error: string | null;
	canAdmin: boolean;
	onCreate: () => void;
	onRetry: () => void;
}) {
	return (
		<Card
			title="Repositories"
			flush
			detail={
				<Show when={props.repos}>
					{(list) => <span>{list().length}</span>}
				</Show>
			}
		>
			<Show
				when={!props.error}
				fallback={
					<div class="git-inset">
						<Notice error>
							{props.error}{" "}
							<Button size="small" onClick={props.onRetry}>
								Retry
							</Button>
						</Notice>
					</div>
				}
			>
				<Show
					when={props.repos}
					fallback={
						<div class="git-inset">
							<Spinner label="Loading repositories" />
						</div>
					}
				>
					{(list) => (
						<Show
							when={list().length > 0}
							fallback={
								<Empty title="No repositories yet">
									{props.canAdmin
										? "Create your first Git repository to browse code and open pull requests."
										: "Ask an administrator to create a repository."}
									<Show when={props.canAdmin}>
										<Button
											variant="primary"
											onClick={props.onCreate}
										>
											Create repository
										</Button>
									</Show>
								</Empty>
							}
						>
							<ul aria-label="Repositories" class="git-list">
								<For each={list()}>
									{(repo) => (
										<li class="git-list-row">
											<div class="git-row-main">
												<div class="git-row-line">
													<Link
														to="/repos/$repo"
														params={{
															repo: repo.name,
														}}
														class="git-row-link"
													>
														{repo.name}
													</Link>
													<Tag>
														{
															ACCESS_LABEL[
																repo.access
															]
														}
													</Tag>
												</div>
												<Show when={repo.description}>
													<span class="truncate git-muted">
														{repo.description}
													</span>
												</Show>
												<span class="git-faint">
													<Show
														when={repo.mainCommit}
														fallback="Empty repository"
													>
														{(tip) => (
															<>
																<span class="git-mono">
																	{shortSha(
																		tip(),
																	)}
																</span>{" "}
																on{" "}
																{
																	repo.defaultBranch
																}
															</>
														)}
													</Show>{" "}
													· updated{" "}
													<span
														title={formatFullDate(
															repo.updatedAt,
														)}
													>
														{formatRelativeTime(
															repo.updatedAt,
														)}
													</span>
												</span>
											</div>
											<div class="git-row-end">
												<Link
													to="/repos/$repo/pulls"
													params={{ repo: repo.name }}
													title={`${repo.openPrs} open pull ${repo.openPrs === 1 ? "request" : "requests"}`}
													class="inline muted"
												>
													<Icon name="pullRequest" />
													<span>{repo.openPrs}</span>
												</Link>
											</div>
										</li>
									)}
								</For>
							</ul>
						</Show>
					)}
				</Show>
			</Show>
		</Card>
	);
}

function CreateRepoDialog(props: {
	onDismiss: () => void;
	onCreated: () => void;
}) {
	const navigate = useNavigate();
	const mutation = createMutation();

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const form = new FormData(event.target as HTMLFormElement);
		const name = String(form.get("name") ?? "")
			.trim()
			.toLowerCase();
		const description = String(form.get("description") ?? "").trim();
		const defaultBranch = String(form.get("defaultBranch") ?? "").trim();
		const input = {
			name,
			...(description && { description }),
			...(defaultBranch && { defaultBranch }),
		};
		void mutation.run(input, async (options) => {
			const created = saved(await gitApi.createRepo(input, options));
			props.onCreated();
			props.onDismiss();
			await navigate({
				to: "/repos/$repo",
				params: { repo: created.name },
			});
		});
	};

	return (
		<Dialog
			title="New repository"
			busy={mutation.pending()}
			onDismiss={props.onDismiss}
		>
			<form class="editor" onSubmit={submit}>
				<Field
					label="Repository name"
					name="name"
					autofocus
					required
					pattern={NEW_REPO_NAME_RE.source}
					maxlength={40}
					placeholder="web"
					description="2 to 40 lowercase letters, digits, and hyphens."
				/>
				<Field
					label="Description"
					name="description"
					maxlength={500}
					placeholder="Optional summary of this repository"
				/>
				<Field
					label="Default branch"
					name="defaultBranch"
					maxlength={100}
					placeholder="main"
				/>
				<Show when={mutation.error()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending()}
					>
						Create repository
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
