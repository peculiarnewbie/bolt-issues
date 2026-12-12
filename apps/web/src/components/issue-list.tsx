import { Link } from "@tanstack/solid-router";
import { createMemo, For, Show } from "solid-js";
import { Button, Tag } from "@bolt-issues/ui";
import type { TeamCache } from "@bolt-issues/client";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { Avatar, Icon, LabelChip, Time } from "./chrome";
import { PriorityGlyph, StateGlyph } from "./glyphs";
import { type Group, type View, PRIORITY } from "./issue-rows";
import { nameOf } from "../directory";
import { VirtualList } from "./virtual-list";

function GroupHead(props: {
	group: Group;
	create?: ((state: string) => void) | undefined;
}) {
	return (
		<div class="issue-group">
			<Show when={props.group.state}>
				{(s) => <StateGlyph category={s().category} />}
			</Show>
			<Show when={props.group.priority !== undefined}>
				<PriorityGlyph priority={props.group.priority!} />
			</Show>
			{props.group.name}
			<span class="quiet">{props.group.ids.length}</span>
			<Show when={props.create && props.group.state}>
				<Button
					size="small"
					variant="ghost"
					aria-label={"New issue in " + props.group.name}
					onClick={() => props.create?.(props.group.key)}
				>
					<Icon name="plus" />
				</Button>
			</Show>
		</div>
	);
}

function Metadata(props: {
	row: SyncedIssue;
	cache: TeamCache;
	layout: View["layout"];
}) {
	return (
		<>
			<Show when={props.layout !== "table"}>
				<Show when={props.row.subIssues.total > 0}>
					<Tag>
						{props.row.subIssues.done}/{props.row.subIssues.total}
					</Tag>
				</Show>
				<Show when={props.row.agentReady}>
					<Tag tone="info">Agent-ready</Tag>
				</Show>
				<Show when={props.row.lease}>
					{(lease) => (
						<Tag tone="success">{lease().label ?? "Claimed"}</Tag>
					)}
				</Show>
			</Show>
			<For each={props.row.labelIds}>
				{(id) => (
					<Show
						when={props.cache.store.labels.find((l) => l.id === id)}
					>
						{(label) => <LabelChip label={label()} />}
					</Show>
				)}
			</For>
		</>
	);
}

function Row(props: { cache: TeamCache; id: string; layout: View["layout"] }) {
	const row = () => props.cache.store.byId[props.id];
	const key = () => props.cache.team + "-" + row()?.number;
	const state = () =>
		props.cache.store.states.find((s) => s.id === row()?.stateId);
	return (
		<Show when={row()}>
			{(item) => (
				<Link
					to="/issue/$key"
					params={{ key: key() }}
					class={"issue-row " + props.layout}
					data-issue-row={props.id}
				>
					<span class="importance">
						<PriorityGlyph priority={item().priority} />
						<Show when={props.layout === "table"}>
							{PRIORITY[item().priority]}
						</Show>
					</span>
					<span class="code">{key()}</span>
					<span class="row-state">
						<Show when={state()}>
							{(s) => (
								<>
									<StateGlyph
										category={s().category}
										name={s().name}
									/>
									<Show when={props.layout === "table"}>
										{s().name}
									</Show>
								</>
							)}
						</Show>
					</span>
					<span class="issue-title">{item().title}</span>
					<span class="row-meta">
						<Metadata
							row={item()}
							cache={props.cache}
							layout={props.layout}
						/>
					</span>
					<span class="row-person">
						<Avatar id={item().assigneeId} />
						<Show when={props.layout === "table"}>
							{nameOf(item().assigneeId)}
						</Show>
					</span>
					<Time at={item().updatedAt} />
				</Link>
			)}
		</Show>
	);
}

export function IssueList(props: {
	cache: TeamCache;
	groups: Group[];
	layout: View["layout"];
	create: ((state: string) => void) | undefined;
}) {
	const groups = createMemo(
		() => new Map(props.groups.map((g) => [g.key, g])),
	);
	const rows = createMemo(() =>
		props.groups.flatMap((g) =>
			g.key === "all" ? g.ids : ["group:" + g.key, ...g.ids],
		),
	);
	return (
		<Show
			when={props.layout === "board"}
			fallback={
				<>
					<Show when={props.layout === "table"}>
						<div class="table-head table">
							<span>Priority</span>
							<span>Key</span>
							<span>State</span>
							<span>Title</span>
							<span>Labels</span>
							<span>Assignee</span>
							<span>Updated</span>
						</div>
					</Show>
					<VirtualList items={rows()} rowHeight={36}>
						{(id) =>
							id.startsWith("group:") ? (
								<Show when={groups().get(id.slice(6))}>
									{(group) => (
										<GroupHead
											group={group()}
											create={props.create}
										/>
									)}
								</Show>
							) : (
								<Row
									cache={props.cache}
									id={id}
									layout={props.layout}
								/>
							)
						}
					</VirtualList>
				</>
			}
		>
			<div class="board-grid">
				<For each={props.groups} keyed={(g) => g.key}>
					{(group) => (
						<section class="board-column">
							<GroupHead group={group()} create={props.create} />
							<VirtualList items={group().ids} rowHeight={122}>
								{(id) => (
									<Row
										id={id}
										cache={props.cache}
										layout="board"
									/>
								)}
							</VirtualList>
						</section>
					)}
				</For>
			</div>
		</Show>
	);
}
