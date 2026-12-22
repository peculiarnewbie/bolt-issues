import "@bolt-issues/client/styles/team-tabs.css";
import { detailOf } from "@bolt-issues/client/api";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Icon, ToggleNavigation } from "../components/chrome";
import { Link } from "../router";
import { Button, Notice, PageBar, Spinner, Tag } from "../ui";
import type { RepoOverview } from "./api";
import { shortSha } from "./diff";
import "./git.css";
import { useGitApi } from "./provider";

export type RepoTab = "code" | "commits" | "pulls" | "settings";

export function RepoLayout(props: {
	repo: string;
	tab: RepoTab;
	subTitle?: string | undefined;
	actions?: ReactNode;
	children: (state: {
		overview: RepoOverview | null;
		reloadOverview: () => void;
	}) => ReactNode;
}) {
	const gitApi = useGitApi();
	const [overview, setOverview] = useState<RepoOverview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [copied, setCopied] = useState(false);

	const loadOverview = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const { data, error: apiError } = await gitApi.getRepo(props.repo);
			if (data) {
				setOverview(data);
			} else {
				setError(detailOf(apiError));
			}
		} catch {
			setError("Could not load repository metadata.");
		} finally {
			setLoading(false);
		}
	}, [gitApi, props.repo]);

	useEffect(() => {
		void loadOverview();
	}, [loadOverview]);

	function copyRemote() {
		if (!overview?.cloneUrl || typeof navigator === "undefined") return;
		void navigator.clipboard?.writeText(overview.cloneUrl).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		});
	}

	const repoBase = `/repos/${encodeURIComponent(props.repo)}`;

	return (
		<main className="panel">
			<PageBar
				title={props.subTitle ?? props.repo}
				heading={!props.subTitle}
				parent={
					<>
						<span className="show-navigation">
							<ToggleNavigation />
						</span>
						<Link className="crumb" to="/repos">
							Repositories
						</Link>
						<span className="slash">/</span>
						{props.subTitle && (
							<>
								<Link className="crumb" to={repoBase}>
									{props.repo}
								</Link>
								<span className="slash">/</span>
							</>
						)}
					</>
				}
				meta={
					overview && (
						<span className="inline">
							<Tag>{overview.access}</Tag>
							{overview.mainCommit && (
								<span
									className="code"
									title={`Default branch (${overview.defaultBranch}) tip: ${overview.mainCommit}`}
								>
									{overview.defaultBranch}@
									{shortSha(overview.mainCommit)}
								</span>
							)}
						</span>
					)
				}
			>
				{overview?.cloneUrl && (
					<div className="git-clone-box">
						<code title={overview.cloneUrl}>
							{overview.cloneUrl}
						</code>
						<Button
							size="small"
							variant="ghost"
							aria-label="Copy clone URL"
							onClick={copyRemote}
						>
							<Icon name="copy" />
							{copied ? "Copied" : "Clone"}
						</Button>
					</div>
				)}
				{props.actions}
			</PageBar>

			<nav className="tabs" aria-label="Repository views">
				<Link
					to={repoBase}
					className="tab"
					activeExact
					data-current={props.tab === "code" ? "true" : "false"}
				>
					<Icon name="code" /> Code
				</Link>
				<Link
					to={`${repoBase}/commits`}
					className="tab"
					data-current={props.tab === "commits" ? "true" : "false"}
				>
					<Icon name="commit" /> Commits
				</Link>
				<Link
					to={`${repoBase}/pulls`}
					className="tab"
					data-current={props.tab === "pulls" ? "true" : "false"}
				>
					<Icon name="pr" /> Pull requests
					{overview && overview.openPrs > 0 && (
						<Tag tone="info">{overview.openPrs}</Tag>
					)}
				</Link>
				<Link
					to={`${repoBase}/settings`}
					className="tab"
					data-current={props.tab === "settings" ? "true" : "false"}
				>
					<Icon name="settings" /> Settings
				</Link>
			</nav>

			<div className="page-body">
				{error && (
					<div style={{ marginBottom: "16px" }}>
						<Notice error>
							{error}{" "}
							<Button
								size="small"
								onClick={() => void loadOverview()}
							>
								Retry
							</Button>
						</Notice>
					</div>
				)}
				{loading && !overview ? (
					<Spinner label="Loading repository" />
				) : (
					props.children({
						overview,
						reloadOverview: () => void loadOverview(),
					})
				)}
			</div>
		</main>
	);
}
