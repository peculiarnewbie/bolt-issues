import type { SyncedIssue, TeamPull } from "@bolt-issues/core/wire";
import { applyPull, emptyState, type Change } from "./apply";

export type { CacheState, Change, TeamMeta } from "./apply";

/** The fields an optimistic edit may change. */
export type IssueEdit = Partial<
	Pick<
		SyncedIssue,
		| "title"
		| "stateId"
		| "priority"
		| "assigneeId"
		| "labelIds"
		| "parentId"
		| "projectId"
		| "startDate"
		| "dueDate"
		| "agentReady"
		| "position"
	>
>;

type Pending = { fields: IssueEdit; version: number | null };

/**
 * One team's data, independent of rendering, storage and transport.
 * Persist only confirmed changes. Call visible(id) when drawing a row.
 */
export function createIssueCache() {
	const confirmed = emptyState();
	const pending = new Map<string, Pending[]>();

	function visible(id: string) {
		const row = confirmed.issues.get(id);
		const edits = pending.get(id);
		if (!row || !edits) return row;
		const result = { ...row };
		for (const edit of edits) Object.assign(result, edit.fields);
		return result;
	}

	// A confirmed later edit supersedes older pending values of those
	// fields. Other fields from the older edits are still visible.
	function retire(id: string, queue: Pending[]) {
		if (confirmed.version === null) return false;
		let changed = false;
		for (let i = queue.length - 1; i >= 0; i--) {
			const edit = queue[i]!;
			if (edit.version === null || edit.version > confirmed.version)
				continue;
			for (let j = 0; j < i; j++) {
				for (const key of Object.keys(
					edit.fields,
				) as (keyof IssueEdit)[]) {
					delete queue[j]!.fields[key];
				}
			}
			queue.splice(i, 1);
			changed = true;
		}
		if (!queue.length) pending.delete(id);
		return changed;
	}

	function begin(id: string, fields: IssueEdit) {
		if (!confirmed.issues.has(id))
			throw new Error(`Issue ${id} isn't in the cache.`);
		const queue = pending.get(id) ?? [];
		const edit: Pending = {
			fields: structuredClone(fields),
			version: null,
		};
		queue.push(edit);
		pending.set(id, queue);
		return {
			confirm(version: number) {
				if (pending.get(id) !== queue) return;
				edit.version = version;
				retire(id, queue);
			},
			reject() {
				if (pending.get(id) !== queue) return;
				const index = queue.indexOf(edit);
				if (index >= 0) queue.splice(index, 1);
				if (!queue.length) pending.delete(id);
			},
		};
	}

	function apply(pull: TeamPull): Change {
		const change = applyPull(confirmed, pull, () => false);
		for (const id of change.remove) pending.delete(id);
		for (const [id, queue] of pending) {
			if (!retire(id, queue)) continue;
			// A no-op write may be acknowledged by an empty delta.
			const row = confirmed.issues.get(id);
			if (row && !change.put.includes(row)) change.put.push(row);
		}
		return change;
	}
	return { confirmed, visible, apply, begin };
}
