import { useNavigate } from "@tanstack/solid-router";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { Button, Empty, Notice, Status } from "@bolt-issues/ui";
import { teamCache } from "@bolt-issues/client";
import { AppBar, Icon } from "./chrome";
import { issueGroups, defaults, type View } from "./issue-rows";
import { Schedule } from "./schedule";
import { IssueList } from "./issue-list";
import { ViewToolbar } from "./view-toolbar";
import { NewIssue } from "./new-issue";
import { Labels } from "./labels";
import { TeamTabs } from "./team-tabs";
import "./workspace.css";

// Returning from a detail page restores this tab's filters without a request.
const recent = new Map<string, View>();
export function Workspace(props: {
	team: string;
	owner: string;
	writable: boolean;
	labels: boolean;
}) {
	const cache = teamCache(props.owner, props.team);

	const navigate = useNavigate();
	const memoryKey = props.owner + ":" + props.team;
	const [view, setView] = createSignal(recent.get(memoryKey) ?? defaults);
	function change(patch: Partial<View>) {
		setView((previous) => {
			const next = { ...previous, ...patch };
			recent.set(memoryKey, next);
			return next;
		});
	}
	const groups = createMemo(() =>
		issueGroups(cache.store, view(), props.owner),
	);
	const [creating, setCreating] = createSignal<{ stateId?: string }>();
	let input: HTMLInputElement | undefined;
	function create(stateId?: string) {
		setCreating(stateId ? { stateId } : {});
	}
	onSettled(() => {
		function keyboard(e: KeyboardEvent) {
			if (
				props.labels ||
				e.defaultPrevented ||
				e.metaKey ||
				e.altKey ||
				e.ctrlKey ||
				e.repeat ||
				document.querySelector("dialog[open]") ||
				(e.target instanceof HTMLElement &&
					e.target.closest("input,textarea,select,[contenteditable]"))
			)
				return;
			if (
				(e.key === "j" || e.key === "k") &&
				(view().layout === "list" || view().layout === "table")
			) {
				// Only mounted rows are queried. The virtualizer keeps extra
				// rows on both sides and scrolls them into view on focus.
				const rows = [
					...document.querySelectorAll<HTMLAnchorElement>(
						"[data-issue-row]",
					),
				];
				const active = rows.findIndex(
					(node) => node === document.activeElement,
				);
				const next =
					active === -1
						? rows.find(
								(row) =>
									row.getBoundingClientRect().top >=
									row
										.closest(".results")!
										.getBoundingClientRect().top,
							)
						: rows[active + (e.key === "j" ? 1 : -1)];
				next?.focus();
				return;
			}
			if (e.key === "/") {
				e.preventDefault();
				input?.focus();
			}
			if (e.key === "c" && props.writable) {
				e.preventDefault();
				create();
			}
		}
		window.addEventListener("keydown", keyboard);
		return () => window.removeEventListener("keydown", keyboard);
	});
	const team = () =>
		cache.store.team ?? { key: props.team, name: props.team };
	return (
		<main class="panel">
			<AppBar
				title={team().name}
				team={team()}
				meta={
					<Status
						tone={
							cache.status() === "live"
								? "success"
								: cache.status() === "offline"
									? "warning"
									: "neutral"
						}
					>
						{cache.store.openIds.length} open · {cache.status()}
					</Status>
				}
			>
				<Show when={props.writable}>
					<Button
						size="small"
						variant="primary"
						title="New issue (c)"
						onClick={() => create()}
					>
						<Icon name="plus" />
						New issue
					</Button>
				</Show>
			</AppBar>
			<TeamTabs team={props.team} labels={props.labels} />
			<Show when={cache.error()}>
				{(error) => (
					<Notice error>
						{error()} <Button onClick={cache.pull}>Retry</Button>
					</Notice>
				)}
			</Show>
			<Show
				when={props.labels}
				fallback={
					<div class="page-body issue-list">
						<ViewToolbar
							cache={cache}
							view={view()}
							change={change}
							input={(node) => {
								input = node;
							}}
						/>
						<Show
							when={groups().length}
							fallback={
								<Show when={cache.synced()}>
									<Show
										when={cache.store.openIds.length}
										fallback={
											<Empty title="No open issues.">
												{props.writable
													? "Press c to create one."
													: ""}
											</Empty>
										}
									>
										<Empty title="No issues match">
											<Button
												onClick={() => change(defaults)}
											>
												Clear filters
											</Button>
										</Empty>
									</Show>
								</Show>
							}
						>
							<div class="results">
								<Show
									when={
										view().layout === "calendar" ||
										view().layout === "timeline"
									}
									fallback={
										<IssueList
											cache={cache}
											groups={groups()}
											layout={view().layout}
											create={
												props.writable
													? create
													: undefined
											}
										/>
									}
								>
									<Schedule
										cache={cache}
										groups={groups()}
										view={view()}
										change={change}
									/>
								</Show>
							</div>
						</Show>
					</div>
				}
			>
				<Labels
					cache={cache}
					writable={props.writable}
					filter={(id) => {
						change({ ...defaults, label: id });
						void navigate({
							to: "/$team",
							params: { team: props.team },
							search: {},
						});
					}}
				/>
			</Show>
			<Show when={creating()}>
				{(draft) => (
					<NewIssue
						cache={cache}
						owner={props.owner}
						stateId={draft().stateId}
						onDismiss={() => setCreating(undefined)}
					/>
				)}
			</Show>
		</main>
	);
}
