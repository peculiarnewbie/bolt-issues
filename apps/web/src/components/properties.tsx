import type { TeamCache, IssueEdit } from "@bolt-issues/client";
import type { SyncedIssue } from "@bolt-issues/core/wire";
import { Card } from "@bolt-issues/ui";
import { createMemo, For, Show } from "solid-js";
import { members, nameOf } from "../directory";
import { Avatar, LabelChip } from "./chrome";
import { PriorityGlyph, StateGlyph } from "./glyphs";
import { PRIORITY } from "@bolt-issues/client/views";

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
	cache: TeamCache;
	owner: string;
	disabled: boolean;
	change: (patch: PropertyPatch) => void;
}) {
	const store = props.cache.store;
	const state = () => store.states.find((s) => s.id === props.row.stateId);
	const options = createMemo(
		() =>
			new Set([
				...members()
					.filter((p) => !p.disabled)
					.map((p) => p.id),
				props.owner,
				...(props.row.assigneeId ? [props.row.assigneeId] : []),
			]),
	);
	function label(id: string, selected: boolean) {
		const ids = new Set(props.row.labelIds);
		if (selected) ids.add(id);
		else ids.delete(id);
		props.change({ labelIds: [...ids] });
	}
	return (
		<Card title="Properties" class="properties">
			<div class="property">
				<span>State</span>
				<label class="picker">
					<Show when={state()}>
						{(s) => <StateGlyph category={s().category} />}
					</Show>
					<span class="truncate">{state()?.name}</span>
					<select
						aria-label="State"
						disabled={props.disabled}
						value={props.row.stateId}
						onChange={(e) =>
							props.change({ stateId: e.currentTarget.value })
						}
					>
						<For each={store.states}>
							{(s) => <option value={s.id}>{s.name}</option>}
						</For>
					</select>
				</label>
			</div>
			<div class="property">
				<span>Priority</span>
				<label class="picker">
					<PriorityGlyph priority={props.row.priority} />
					{PRIORITY[props.row.priority]}
					<select
						aria-label="Priority"
						disabled={props.disabled}
						value={String(props.row.priority)}
						onChange={(e) =>
							props.change({
								priority: Number(e.currentTarget.value),
							})
						}
					>
						<For each={PRIORITY}>
							{(name, i) => <option value={i()}>{name}</option>}
						</For>
					</select>
				</label>
			</div>
			<div class="property">
				<span>Assignee</span>
				<label class="picker">
					<Avatar id={props.row.assigneeId} />
					<span class="truncate">{nameOf(props.row.assigneeId)}</span>
					<select
						aria-label="Assignee"
						disabled={props.disabled}
						value={props.row.assigneeId ?? ""}
						onChange={(e) =>
							props.change({
								assigneeId: e.currentTarget.value || null,
							})
						}
					>
						<option value="">Unassigned</option>
						<For each={[...options()]}>
							{(id) => (
								<option value={id}>
									{nameOf(id)}
									{id === props.owner ? " (you)" : ""}
								</option>
							)}
						</For>
					</select>
				</label>
			</div>
			<div class="property">
				<span>Labels</span>
				<div class="flow">
					<For
						each={store.labels}
						fallback={<span class="quiet">No labels</span>}
					>
						{(item) => (
							<label class="check-line">
								<input
									type="checkbox"
									disabled={props.disabled}
									aria-label={item.name}
									checked={props.row.labelIds.includes(
										item.id,
									)}
									onChange={(e) =>
										label(item.id, e.currentTarget.checked)
									}
								/>
								<LabelChip label={item} />
							</label>
						)}
					</For>
				</div>
			</div>
			<label class="property">
				<span>Start date</span>
				<input
					type="date"
					disabled={props.disabled}
					value={props.row.startDate ?? ""}
					onChange={(e) =>
						props.change({
							startDate: e.currentTarget.value || null,
						})
					}
				/>
			</label>
			<label class="property">
				<span>Due date</span>
				<input
					type="date"
					disabled={props.disabled}
					value={props.row.dueDate ?? ""}
					onChange={(e) =>
						props.change({ dueDate: e.currentTarget.value || null })
					}
				/>
			</label>
			<label class="property">
				<span>Agent-ready</span>
				<input
					type="checkbox"
					disabled={props.disabled}
					checked={props.row.agentReady}
					onChange={(e) =>
						props.change({ agentReady: e.currentTarget.checked })
					}
				/>
			</label>
			<Show when={props.row.lease}>
				{(lease) => (
					<div class="property">
						<span>Claimed by</span>
						{lease().label ?? nameOf(lease().holderId)}
					</div>
				)}
			</Show>
		</Card>
	);
}
