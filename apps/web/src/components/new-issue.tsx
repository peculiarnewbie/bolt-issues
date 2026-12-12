import { useNavigate } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import { Button, Dialog, Field, TextArea, Notice } from "@bolt-issues/ui";
import type { TeamCache } from "@bolt-issues/client";
import { api } from "../api";
import { PRIORITY } from "./issue-rows";
import { createMutation, saved } from "./mutation";

export function NewIssue(props: {
	cache: TeamCache;
	owner: string;
	parent?: string;
	stateId?: string | undefined;
	onDismiss: () => void;
}) {
	const navigate = useNavigate();
	const mutation = createMutation();
	const team = props.cache.team;
	function create(e: SubmitEvent) {
		e.preventDefault();
		const form = new FormData(e.target as HTMLFormElement);
		const text = (name: string) => String(form.get(name) ?? "").trim();
		const input = {
			team,
			title: text("title"),
			body: String(form.get("body")),
			priority: Number(text("priority")),
			agentReady: form.has("ready"),
			criteria: text("criteria")
				.split("\n")
				.map((line) => line.replace(/^[-*]\s*(\[ \]\s*)?/, "").trim())
				.filter(Boolean),
			...(props.parent && { parentKey: props.parent }),
			...(form.has("mine") && { assigneeId: props.owner }),
			...(text("state") && { stateId: text("state") }),
			...(text("start") && { startDate: text("start") }),
			...(text("due") && { dueDate: text("due") }),
		};
		void mutation.run(input, async (options) => {
			const { key } = saved(await api.issues.post(input, options));
			void props.cache.pull();
			props.onDismiss();
			await navigate({ to: "/issue/$key", params: { key } });
		});
	}
	return (
		<Dialog
			title={
				props.parent
					? "New sub-issue of " + props.parent
					: "New " + team + " issue"
			}
			busy={mutation.pending()}
			onDismiss={props.onDismiss}
		>
			<form onSubmit={create} class="editor">
				<Field
					name="title"
					label="Title"
					maxlength={300}
					required
					autofocus
					pattern=".*\S.*"
				/>
				<Field label="Description">
					{(control) => (
						<TextArea
							{...control}
							name="body"
							rows={4}
							maxlength={100000}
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
				<div class="form-grid">
					<Field label="State">
						{(control) => (
							<select {...control} name="state">
								<For each={props.cache.store.states}>
									{(s) => (
										<option
											value={s.id}
											selected={
												props.stateId
													? s.id === props.stateId
													: s.category === "unstarted"
											}
										>
											{s.name}
										</option>
									)}
								</For>
							</select>
						)}
					</Field>
					<Field label="Priority">
						{(control) => (
							<select {...control} name="priority">
								<For each={PRIORITY}>
									{(name, i) => (
										<option value={i()}>{name}</option>
									)}
								</For>
							</select>
						)}
					</Field>
					<Field type="date" name="start" label="Start date" />
					<Field type="date" name="due" label="Due date" />
					<label class="check-line">
						<input type="checkbox" name="ready" />
						Agent-ready
					</label>
					<label class="check-line">
						<input type="checkbox" name="mine" />
						Assign to me
					</label>
				</div>
				<Show when={mutation.error()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						variant="ghost"
						disabled={mutation.pending()}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending()}
					>
						{props.parent ? "Create sub-issue" : "Create issue"}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
