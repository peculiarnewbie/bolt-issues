import type { Me } from "@bolt-issues/client/api";
import { Notice } from "../ui";
import { CodePage } from "./code-page";
import { CommitDetailPage, CommitsPage } from "./commits-page";
import { PrDetailPage } from "./pr-detail-page";
import { GitProvider } from "./provider";
import { PullsPage } from "./pulls-page";
import { ReposPage } from "./repos-page";
import { SettingsPage } from "./settings-page";

export type GitRouteView =
	| { kind: "repos" }
	| { kind: "code"; repo: string }
	| { kind: "commits"; repo: string }
	| { kind: "commit"; repo: string; sha: string }
	| { kind: "pulls"; repo: string }
	| { kind: "pull"; repo: string; number: number }
	| { kind: "settings"; repo: string };

export function GitView(props: {
	view: GitRouteView;
	me: Me;
	search: URLSearchParams;
}) {
	if (!props.me.permissions.includes("repos.read")) {
		return (
			<main className="panel">
				<div className="page-body">
					<Notice error>
						Repositories are unavailable for this account.
					</Notice>
				</div>
			</main>
		);
	}

	return (
		<GitProvider sessionKey={props.me.id}>
			{renderGitView(props.view, props.me, props.search)}
		</GitProvider>
	);
}

function renderGitView(view: GitRouteView, me: Me, search: URLSearchParams) {
	switch (view.kind) {
		case "repos":
			return <ReposPage me={me} />;
		case "code":
			return (
				<CodePage
					key={view.repo}
					repo={view.repo}
					me={me}
					search={search}
				/>
			);
		case "commits":
			return (
				<CommitsPage
					key={view.repo}
					repo={view.repo}
					me={me}
					search={search}
				/>
			);
		case "commit":
			return (
				<CommitDetailPage
					key={`${view.repo}:${view.sha}`}
					repo={view.repo}
					sha={view.sha}
				/>
			);
		case "pulls":
			return (
				<PullsPage
					key={view.repo}
					repo={view.repo}
					me={me}
					search={search}
				/>
			);
		case "pull":
			return (
				<PrDetailPage
					key={`${view.repo}#${view.number}`}
					repo={view.repo}
					number={view.number}
					me={me}
				/>
			);
		case "settings":
			return <SettingsPage key={view.repo} repo={view.repo} me={me} />;
	}
}
