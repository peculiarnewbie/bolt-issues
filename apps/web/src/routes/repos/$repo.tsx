import { createFileRoute, Link, Outlet } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { Button, Empty, Notice, Spinner } from "@bolt-issues/ui";
import { AppBar } from "../../components/chrome";
import { isRepoName } from "../../components/git/format";
import {
	RepoProvider,
	useRepoContext,
} from "../../components/git/repo-context";
import { RepoHeader } from "../../components/git/repo-header";
import { requireSession } from "../../session";

export const Route = createFileRoute("/repos/$repo")({
	// Layout loader makes no blocking network calls on client navigation.
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: RepoLayout,
});

function RepoLayout() {
	const params = Route.useParams();
	return (
		<Show
			when={isRepoName(params().repo)}
			fallback={
				<main class="panel">
					<AppBar title="Unknown repository" />
					<div class="page-body">
						<Empty title="No such repository">
							“{params().repo}” is not a valid repository name.
							<Link to="/repos" class="text-link">
								Back to repositories →
							</Link>
						</Empty>
					</div>
				</main>
			}
		>
			<RepoProvider repo={params().repo}>
				<RepoShell />
			</RepoProvider>
		</Show>
	);
}

function RepoShell() {
	const ctx = useRepoContext();
	return (
		<main class="panel">
			<RepoHeader />
			<Show
				when={!ctx.error()}
				fallback={
					<div class="page-body">
						<Notice error>
							{ctx.error()}{" "}
							<Button
								size="small"
								onClick={() => void ctx.refreshOverview()}
							>
								Retry
							</Button>
						</Notice>
					</div>
				}
			>
				<Show
					when={!ctx.loading() || ctx.overview()}
					fallback={
						<div class="page-body">
							<Spinner label="Loading repository" />
						</div>
					}
				>
					<Outlet />
				</Show>
			</Show>
		</main>
	);
}
