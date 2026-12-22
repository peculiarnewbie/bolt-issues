import "@bolt-issues/client/styles/workspace.css";
import {
	createViewMemory,
	defaults,
	issueGroups,
	type View,
} from "@bolt-issues/client/views";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, saved, useTeamStore } from "../hooks";
import { useNavigate } from "../router";
import { Button, Empty, Notice, Status } from "../ui";
import { AppBar, Icon } from "./chrome";
import { IssueList } from "./issue-list";
import { Labels } from "./labels";
import { NewIssue } from "./new-issue";
import { Schedule } from "./schedule";
import { TeamTabs } from "./team-tabs";
import { ViewToolbar } from "./view-toolbar";

// Returning from a detail page restores this tab's filters without a request.
const recent = createViewMemory();

export function Workspace(props: {
	team: string;
	owner: string;
	writable: boolean;
	labels: boolean;
}) {
	const teamData = useTeamStore(props.owner, props.team);
	const navigate = useNavigate();
	const memoryKey = `${props.owner}:${props.team}`;

	const [view, setView] = useState<View>(() => recent.get(memoryKey));
	const [creating, setCreating] = useState<
		{ stateId?: string | undefined } | undefined
	>();
	const [moveError, setMoveError] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		setView(recent.get(memoryKey));
		setCreating(undefined);
		setMoveError("");
	}, [memoryKey]);

	const change = useCallback(
		(patch: Partial<View>) => {
			setView((previous) =>
				recent.set(memoryKey, { ...previous, ...patch }),
			);
		},
		[memoryKey],
	);

	const groups = useMemo(
		() => issueGroups(teamData.store, view, props.owner),
		[teamData.store, view, props.owner],
	);

	const openCreate = useCallback((stateId?: string) => {
		setCreating(stateId ? { stateId } : {});
	}, []);

	const moveState = useCallback(
		(row: SyncedIssue, stateId: string) => {
			setMoveError("");
			const key = `${props.team}-${row.number}`;
			void teamData
				.edit(row.id, { stateId }, async () =>
					saved(await api.patchIssue(key, { stateId })),
				)
				.catch((cause) => {
					setMoveError(
						cause instanceof Error
							? cause.message
							: "Could not move issue.",
					);
				});
		},
		[props.team, teamData],
	);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (
				props.labels ||
				event.defaultPrevented ||
				event.metaKey ||
				event.altKey ||
				event.ctrlKey ||
				event.repeat ||
				document.querySelector("dialog[open]") ||
				(event.target instanceof HTMLElement &&
					event.target.closest(
						"input,textarea,select,[contenteditable]",
					))
			) {
				return;
			}
			if (
				(event.key === "j" || event.key === "k") &&
				(view.layout === "list" || view.layout === "table")
			) {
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
						? rows.find((row) => {
								const results = row.closest(".results");
								return (
									results &&
									row.getBoundingClientRect().top >=
										results.getBoundingClientRect().top
								);
							})
						: rows[active + (event.key === "j" ? 1 : -1)];
				next?.focus();
				return;
			}
			if (event.key === "/") {
				event.preventDefault();
				inputRef.current?.focus();
				return;
			}
			if (event.key === "c" && props.writable) {
				event.preventDefault();
				openCreate();
			}
		}
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [props.labels, props.writable, view.layout, openCreate]);

	const team = teamData.store.team ?? { key: props.team, name: props.team };
	const statusTone =
		teamData.status === "live"
			? "success"
			: teamData.status === "offline"
				? "warning"
				: "neutral";

	return (
		<main className="panel">
			<AppBar
				title={team.name}
				team={team}
				meta={
					<Status tone={statusTone}>
						{teamData.store.openIds.length} open · {teamData.status}
					</Status>
				}
			>
				{props.writable && (
					<Button
						size="small"
						variant="primary"
						title="New issue (c)"
						onClick={() => openCreate()}
					>
						<Icon name="plus" />
						New issue
					</Button>
				)}
			</AppBar>
			<TeamTabs team={props.team} labels={props.labels} />
			{teamData.error && (
				<Notice error>
					{teamData.error}{" "}
					<Button size="small" onClick={() => void teamData.pull()}>
						Retry
					</Button>
				</Notice>
			)}
			{moveError && <Notice error>{moveError}</Notice>}
			{props.labels ? (
				<Labels
					team={props.team}
					store={teamData.store}
					pull={teamData.pull}
					writable={props.writable}
					filter={(id) => {
						change({ ...defaults, label: id });
						navigate(`/${props.team}`);
					}}
				/>
			) : (
				<div className="page-body issue-list">
					<ViewToolbar
						team={props.team}
						store={teamData.store}
						view={view}
						change={change}
						inputRef={inputRef}
					/>
					{groups.length > 0 ? (
						<div className="results">
							{view.layout === "calendar" ||
							view.layout === "timeline" ? (
								<Schedule
									team={props.team}
									store={teamData.store}
									groups={groups}
									view={view}
									change={change}
								/>
							) : (
								<IssueList
									team={props.team}
									store={teamData.store}
									groups={groups}
									layout={view.layout}
									create={
										props.writable ? openCreate : undefined
									}
									onMoveState={
										props.writable ? moveState : undefined
									}
								/>
							)}
						</div>
					) : teamData.synced ? (
						teamData.store.openIds.length === 0 ? (
							<Empty title="No open issues.">
								{props.writable ? "Press c to create one." : ""}
							</Empty>
						) : (
							<Empty title="No issues match">
								<Button onClick={() => change(defaults)}>
									Clear filters
								</Button>
							</Empty>
						)
					) : null}
				</div>
			)}
			{creating && (
				<NewIssue
					team={props.team}
					store={teamData.store}
					pull={teamData.pull}
					owner={props.owner}
					stateId={creating.stateId}
					onDismiss={() => setCreating(undefined)}
				/>
			)}
		</main>
	);
}
