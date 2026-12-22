import type { TeamStore } from "@bolt-issues/client/store";
import { parseCriteriaText, PRIORITY } from "@bolt-issues/client/views";
import { useMemo, useState, type FormEvent } from "react";
import { api, saved, useDirectory, useMutation } from "../hooks";
import { useNavigate } from "../router";
import { Button, Dialog, Field, Notice, TextArea } from "../ui";
import { LabelChip } from "./chrome";

export function NewIssue(props: {
	team: string;
	store: TeamStore;
	pull: () => Promise<void>;
	owner: string;
	parent?: string | undefined;
	stateId?: string | undefined;
	onDismiss: () => void;
}) {
	const navigate = useNavigate();
	const mutation = useMutation();
	const { members, nameOf } = useDirectory();
	const [selectedLabels, setSelectedLabels] = useState<string[]>([]);

	const defaultState = useMemo(() => {
		if (props.stateId) return props.stateId;
		return (
			props.store.states.find((s) => s.category === "unstarted")?.id ??
			props.store.states[0]?.id ??
			""
		);
	}, [props.stateId, props.store.states]);

	const assigneeOptions = useMemo(
		() => [
			...new Set([
				props.owner,
				...members.filter((p) => !p.disabled).map((p) => p.id),
			]),
		],
		[members, props.owner],
	);

	function toggleLabel(id: string, checked: boolean) {
		setSelectedLabels((prev) =>
			checked
				? [...new Set([...prev, id])]
				: prev.filter((x) => x !== id),
		);
	}

	function create(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const text = (name: string) => String(form.get(name) ?? "").trim();
		const assignee = text("assignee");
		const input = {
			team: props.team,
			title: text("title"),
			body: String(form.get("body") ?? ""),
			priority: Number(text("priority")),
			agentReady: form.has("ready"),
			criteria: parseCriteriaText(text("criteria")),
			...(props.parent && { parentKey: props.parent }),
			...(assignee && { assigneeId: assignee }),
			...(text("state") && { stateId: text("state") }),
			...(text("start") && { startDate: text("start") }),
			...(text("due") && { dueDate: text("due") }),
		};
		const labelIds = selectedLabels;
		void mutation.run({ input, labelIds }, async (options) => {
			const { key } = saved(await api.createIssue(input, options));
			if (labelIds.length > 0) {
				await api.patchIssue(key, { labelIds });
			}
			void props.pull();
			props.onDismiss();
			navigate(`/issue/${key}`);
		});
	}

	return (
		<Dialog
			title={
				props.parent
					? `New sub-issue of ${props.parent}`
					: `New ${props.team} issue`
			}
			busy={mutation.pending}
			onDismiss={props.onDismiss}
		>
			<form onSubmit={create} className="editor">
				<Field
					name="title"
					label="Title"
					maxLength={300}
					required
					autoFocus
					pattern=".*\S.*"
				/>
				<Field label="Description">
					{(control) => (
						<TextArea
							{...control}
							name="body"
							rows={4}
							maxLength={100000}
						/>
					)}
				</Field>
				<Field
					label="Acceptance criteria"
					description="One requirement per line."
				>
					{(control) => (
						<TextArea {...control} name="criteria" rows={2} />
					)}
				</Field>
				<div className="form-grid">
					<Field label="State">
						{(control) => (
							<select
								{...control}
								name="state"
								defaultValue={defaultState}
							>
								{props.store.states.map((s) => (
									<option key={s.id} value={s.id}>
										{s.name}
									</option>
								))}
							</select>
						)}
					</Field>
					<Field label="Priority">
						{(control) => (
							<select
								{...control}
								name="priority"
								defaultValue="0"
							>
								{PRIORITY.map((name, index) => (
									<option key={name} value={String(index)}>
										{name}
									</option>
								))}
							</select>
						)}
					</Field>
					<Field label="Assignee">
						{(control) => (
							<select
								{...control}
								name="assignee"
								defaultValue=""
							>
								<option value="">Unassigned</option>
								{assigneeOptions.map((id) => (
									<option key={id} value={id}>
										{nameOf(id)}
										{id === props.owner ? " (you)" : ""}
									</option>
								))}
							</select>
						)}
					</Field>
					<label className="check-line">
						<input type="checkbox" name="ready" />
						Agent-ready
					</label>
					<Field type="date" name="start" label="Start date" />
					<Field type="date" name="due" label="Due date" />
				</div>
				{props.store.labels.length > 0 && (
					<div className="ui-field">
						<span className="ui-field-label">Labels</span>
						<div className="flow">
							{props.store.labels.map((label) => (
								<label key={label.id} className="check-line">
									<input
										type="checkbox"
										aria-label={label.name}
										checked={selectedLabels.includes(
											label.id,
										)}
										onChange={(event) =>
											toggleLabel(
												label.id,
												event.currentTarget.checked,
											)
										}
									/>
									<LabelChip label={label} />
								</label>
							))}
						</div>
					</div>
				)}
				{mutation.error && <Notice error>{mutation.error}</Notice>}
				<div className="actions">
					<Button
						variant="ghost"
						disabled={mutation.pending}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending}
					>
						{props.parent ? "Create sub-issue" : "Create issue"}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
