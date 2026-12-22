import type { TeamStore } from "@bolt-issues/client/store";
import {
	flattenGroupRows,
	PRIORITY,
	type Group,
	type View,
} from "@bolt-issues/client/views";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { useMemo } from "react";
import { useDirectory } from "../hooks";
import { Link } from "../router";
import { Button, Tag } from "../ui";
import { Avatar, Icon, LabelChip, Time } from "./chrome";
import { PriorityGlyph, StateGlyph } from "./glyphs";
import { VirtualList } from "./virtual-list";

function GroupHead(props: {
	group: Group;
	create?: ((stateId: string) => void) | undefined;
}) {
	const wipLimit = props.group.state?.wipLimit;
	const overLimit = wipLimit != null && props.group.ids.length > wipLimit;
	return (
		<div className="issue-group">
			{props.group.state && (
				<StateGlyph category={props.group.state.category} />
			)}
			{props.group.priority !== undefined && (
				<PriorityGlyph priority={props.group.priority} />
			)}
			<span>{props.group.name}</span>
			<span className={overLimit ? "board-wip-over" : "quiet"}>
				{props.group.ids.length}
				{wipLimit != null ? ` / ${wipLimit}` : ""}
			</span>
			{props.create && props.group.state && (
				<Button
					size="small"
					variant="ghost"
					aria-label={`New issue in ${props.group.name}`}
					onClick={() => props.create?.(props.group.key)}
				>
					<Icon name="plus" />
				</Button>
			)}
		</div>
	);
}

function Metadata(props: {
	row: SyncedIssue;
	store: TeamStore;
	layout: View["layout"];
}) {
	return (
		<>
			{props.layout !== "table" && (
				<>
					{props.row.subIssues.total > 0 && (
						<Tag>
							{props.row.subIssues.done}/
							{props.row.subIssues.total}
						</Tag>
					)}
					{props.row.agentReady && <Tag tone="info">Agent-ready</Tag>}
					{props.row.lease && (
						<Tag tone="success">
							{props.row.lease.label ?? "Claimed"}
						</Tag>
					)}
				</>
			)}
			{props.row.labelIds.map((id) => {
				const label = props.store.labels.find((l) => l.id === id);
				return label ? <LabelChip key={id} label={label} /> : null;
			})}
		</>
	);
}

function Row(props: {
	team: string;
	store: TeamStore;
	id: string;
	layout: View["layout"];
	onMoveState?: ((row: SyncedIssue, stateId: string) => void) | undefined;
}) {
	const { nameOf } = useDirectory();
	const row = props.store.byId[props.id];
	if (!row) return null;
	const key = `${props.team}-${row.number}`;
	const state = props.store.states.find((s) => s.id === row.stateId);

	const link = (
		<Link
			to={`/issue/${key}`}
			className={`issue-row ${props.layout}`}
			data-issue-row={props.id}
		>
			<span className="importance">
				<PriorityGlyph priority={row.priority} />
				{props.layout === "table" && PRIORITY[row.priority]}
			</span>
			<span className="code">{key}</span>
			<span className="row-state">
				{state && (
					<>
						<StateGlyph
							category={state.category}
							name={state.name}
						/>
						{props.layout === "table" && state.name}
					</>
				)}
			</span>
			<span className="issue-title">{row.title}</span>
			<span className="row-meta">
				<Metadata row={row} store={props.store} layout={props.layout} />
			</span>
			<span className="row-person">
				<Avatar id={row.assigneeId} />
				{props.layout === "table" && nameOf(row.assigneeId)}
			</span>
			<Time at={row.updatedAt} />
		</Link>
	);

	if (props.layout !== "board") return link;

	return (
		<div className="board-card-wrap">
			{props.onMoveState && (
				<select
					className="board-state-select"
					aria-label={`Change state for ${key}`}
					title="Change state"
					value={row.stateId}
					onChange={(event) => {
						const next = event.currentTarget.value;
						if (next !== row.stateId) {
							props.onMoveState?.(row, next);
						}
					}}
				>
					{props.store.states.map((s) => (
						<option key={s.id} value={s.id}>
							{s.name}
						</option>
					))}
				</select>
			)}
			{link}
		</div>
	);
}

export function IssueList(props: {
	team: string;
	store: TeamStore;
	groups: Group[];
	layout: View["layout"];
	create?: ((stateId: string) => void) | undefined;
	onMoveState?: ((row: SyncedIssue, stateId: string) => void) | undefined;
}) {
	const groupMap = useMemo(
		() => new Map(props.groups.map((g) => [g.key, g])),
		[props.groups],
	);
	const rows = useMemo(() => flattenGroupRows(props.groups), [props.groups]);

	if (props.layout === "board") {
		return (
			<div className="board-grid">
				{props.groups.map((group) => (
					<section key={group.key} className="board-column">
						<GroupHead group={group} create={props.create} />
						<VirtualList items={group.ids} rowHeight={122}>
							{(id) => (
								<Row
									team={props.team}
									store={props.store}
									id={id}
									layout="board"
									onMoveState={props.onMoveState}
								/>
							)}
						</VirtualList>
					</section>
				))}
			</div>
		);
	}

	return (
		<>
			{props.layout === "table" && (
				<div className="table-head table">
					<span>Priority</span>
					<span>Key</span>
					<span>State</span>
					<span>Title</span>
					<span>Labels</span>
					<span>Assignee</span>
					<span>Updated</span>
				</div>
			)}
			<VirtualList items={rows} rowHeight={36}>
				{(id) => {
					if (id.startsWith("group:")) {
						const group = groupMap.get(id.slice(6));
						return group ? (
							<GroupHead group={group} create={props.create} />
						) : null;
					}
					return (
						<Row
							team={props.team}
							store={props.store}
							id={id}
							layout={props.layout}
						/>
					);
				}}
			</VirtualList>
		</>
	);
}
