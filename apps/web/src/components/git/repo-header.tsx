import "@bolt-issues/client/styles/team-tabs.css";
import "./git.css";
import { Link, useLocation } from "@tanstack/solid-router";
import { createSignal, Show } from "solid-js";
import { Button, PageBar, Tag } from "@bolt-issues/ui";
import { Icon, ToggleNavigation } from "../chrome";
import { formatFullDate, formatRelativeTime, shortSha } from "./format";
import { useRepoContext } from "./repo-context";

const ACCESS_LABEL = {
	maintainer: "Maintainer",
	writer: "Writer",
	reader: "Read-only",
} as const;

export function RepoHeader() {
	const ctx = useRepoContext();
	const location = useLocation();
	const [copied, setCopied] = createSignal(false);

	const activeTab = () => {
		const path = location().pathname;
		const prefix = `/repos/${encodeURIComponent(ctx.repo())}`;
		const rawPrefix = `/repos/${ctx.repo()}`;
		const rest = path.startsWith(prefix)
			? path.slice(prefix.length)
			: path.startsWith(rawPrefix)
				? path.slice(rawPrefix.length)
				: "";
		if (rest.startsWith("/commits")) return "commits";
		if (rest.startsWith("/pulls") || rest.startsWith("/pr/"))
			return "pulls";
		if (rest.startsWith("/settings")) return "settings";
		return "code";
	};

	const copyRemote = async () => {
		const remote = ctx.overview()?.cloneUrl;
		if (!remote) return;
		try {
			await navigator.clipboard.writeText(remote);
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		} catch {
			// Ignore clipboard failures in restricted contexts.
		}
	};

	return (
		<>
			<PageBar
				title={ctx.repo()}
				parent={
					<>
						<span class="show-navigation">
							<ToggleNavigation />
						</span>
						<Link class="crumb" to="/repos">
							Repos
						</Link>
						<span class="slash">/</span>
					</>
				}
				meta={
					<Show when={ctx.overview()}>
						{(ov) => (
							<>
								<Tag>{ACCESS_LABEL[ov().access]}</Tag>
								<Show when={ov().description}>
									<span
										class="muted truncate"
										title={ov().description}
									>
										{ov().description}
									</span>
								</Show>
							</>
						)}
					</Show>
				}
			>
				<Show when={ctx.overview()}>
					{(ov) => (
						<div class="inline">
							<Show when={ov().mainCommit}>
								{(tip) => (
									<span
										class="git-tip-chip"
										title={`${ov().defaultBranch} tip ${tip()}`}
									>
										<Icon name="branch" />
										{ov().defaultBranch} · {shortSha(tip())}
									</span>
								)}
							</Show>
							<span
								class="quiet"
								title={formatFullDate(ov().updatedAt)}
							>
								updated {formatRelativeTime(ov().updatedAt)}
							</span>
							<Show when={ov().cloneUrl}>
								<Button
									size="small"
									variant="ghost"
									onClick={copyRemote}
									title={ov().cloneUrl}
								>
									<Icon name={copied() ? "check" : "copy"} />
									{copied() ? "Copied URL" : "Copy clone URL"}
								</Button>
							</Show>
						</div>
					)}
				</Show>
			</PageBar>
			<nav class="tabs" aria-label="Repository views">
				<Link
					to="/repos/$repo"
					params={{ repo: ctx.repo() }}
					class="tab"
					data-current={activeTab() === "code" ? "true" : "false"}
				>
					<Icon name="code" /> Code
				</Link>
				<Link
					to="/repos/$repo/commits"
					params={{ repo: ctx.repo() }}
					class="tab"
					data-current={activeTab() === "commits" ? "true" : "false"}
				>
					<Icon name="commit" /> Commits
				</Link>
				<Link
					to="/repos/$repo/pulls"
					params={{ repo: ctx.repo() }}
					class="tab"
					data-current={activeTab() === "pulls" ? "true" : "false"}
				>
					<Icon name="pullRequest" /> Pull requests
					<Show when={ctx.overview()}>
						{(ov) => <Tag>{ov().openPrs}</Tag>}
					</Show>
				</Link>
				<Link
					to="/repos/$repo/settings"
					params={{ repo: ctx.repo() }}
					class="tab"
					data-current={activeTab() === "settings" ? "true" : "false"}
				>
					<Icon name="settings" /> Settings
				</Link>
			</nav>
		</>
	);
}
