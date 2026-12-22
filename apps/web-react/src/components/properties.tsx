import type { IssueEdit, TeamStore } from "@bolt-issues/client/store";
import { PRIORITY } from "@bolt-issues/client/views";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { useMemo } from "react";
import { useDirectory } from "../hooks";
import { Link } from "../router";
import { Card } from "../ui";
import { Avatar, LabelChip } from "./chrome";
import { PriorityGlyph, StateGlyph } from "./glyphs";

export type PropertyPatch = Pick<
	IssueEdit,
	| "priority"
	| "stateId"
	| "assigneeId"
	| "startDate"
	| "dueDate"
	| "agentReady"
	| "labelIds"
>;

export function Properties(props: {
	row: Omit<SyncedIssue, "subIssues">;
	store: TeamStore;
	owner: string;
	disabled: boolean;
	parent?: { key: string; title: string } | null | undefined;
	change: (patch: PropertyPatch) => void;
}) {
	const { members, nameOf } = useDirectory();
	const state = props.store.states.find((s) => s.id === props.row.stateId);

	const options = useMemo(
		() => [
			...new Set([
				...members.filter((p) => !p.disabled).map((p) => p.id),
				props.owner,
				...(props.row.assigneeId ? [props.row.assigneeId] : []),
			]),
		],
		[members, props.owner, props.row.assigneeId],
	);

	function toggleLabel(id: string, selected: boolean) {
		const ids = new Set(props.row.labelIds);
		if (selected) ids.add(id);
		else ids.delete(id);
		props.change({ labelIds: [...ids] });
	}

	return (
		<Card title="Properties" className="properties">
			<div className="property">
				<span>State</span>
				<label className="picker">
					{state && <StateGlyph category={state.category} />}
					<span className="truncate">{state?.name}</span>
					<select
						aria-label="State"
						disabled={props.disabled}
						value={props.row.stateId}
						onChange={(event) =>
							props.change({ stateId: event.currentTarget.value })
						}
					>
						{props.store.states.map((s) => (
							<option key={s.id} value={s.id}>
								{s.name}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="property">
				<span>Priority</span>
				<label className="picker">
					<PriorityGlyph priority={props.row.priority} />
					<span>{PRIORITY[props.row.priority]}</span>
					<select
						aria-label="Priority"
						disabled={props.disabled}
						value={String(props.row.priority)}
						onChange={(event) =>
							props.change({
								priority: Number(event.currentTarget.value),
							})
						}
					>
						{PRIORITY.map((name, index) => (
							<option key={name} value={String(index)}>
								{name}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="property">
				<span>Assignee</span>
				<label className="picker">
					<Avatar id={props.row.assigneeId} />
					<span className="truncate">
						{nameOf(props.row.assigneeId)}
					</span>
					<select
						aria-label="Assignee"
						disabled={props.disabled}
						value={props.row.assigneeId ?? ""}
						onChange={(event) =>
							props.change({
								assigneeId: event.currentTarget.value || null,
							})
						}
					>
						<option value="">Unassigned</option>
						{options.map((id) => (
							<option key={id} value={id}>
								{nameOf(id)}
								{id === props.owner ? " (you)" : ""}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="property">
				<span>Labels</span>
				<div className="flow">
					{props.store.labels.length === 0 ? (
						<span className="quiet">No labels</span>
					) : (
						props.store.labels.map((item) => (
							<label key={item.id} className="check-line">
								<input
									type="checkbox"
									disabled={props.disabled}
									aria-label={item.name}
									checked={props.row.labelIds.includes(
										item.id,
									)}
									onChange={(event) =>
										toggleLabel(
											item.id,
											event.currentTarget.checked,
										)
									}
								/>
								<LabelChip label={item} />
							</label>
						))
					)}
				</div>
			</div>
			<label className="property">
				<span>Start date</span>
				<input
					type="date"
					disabled={props.disabled}
					value={props.row.startDate ?? ""}
					onChange={(event) =>
						props.change({
							startDate: event.currentTarget.value || null,
						})
					}
				/>
			</label>
			<label className="property">
				<span>Due date</span>
				<input
					type="date"
					disabled={props.disabled}
					value={props.row.dueDate ?? ""}
					onChange={(event) =>
						props.change({
							dueDate: event.currentTarget.value || null,
						})
					}
				/>
			</label>
			<label className="property">
				<span>Agent-ready</span>
				<input
					type="checkbox"
					disabled={props.disabled}
					checked={props.row.agentReady}
					onChange={(event) =>
						props.change({
							agentReady: event.currentTarget.checked,
						})
					}
				/>
			</label>
			{props.parent && (
				<div className="property">
					<span>Parent</span>
					<Link
						to={`/issue/${props.parent.key}`}
						className="text-link truncate"
						title={props.parent.title}
					>
						{props.parent.key}
					</Link>
				</div>
			)}
			{props.row.lease && (
				<div className="property">
					<span>Claimed by</span>
					<span className="truncate">
						{props.row.lease.label ??
							nameOf(props.row.lease.holderId)}
					</span>
				</div>
			)}
		</Card>
	);
}
