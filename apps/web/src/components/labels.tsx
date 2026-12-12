import { createMemo, createSignal, For, Show } from "solid-js";
import { Button, Dialog, Empty, Field, Notice } from "@bolt-issues/ui";
import type { TeamCache } from "@bolt-issues/client";
import type { SyncedLabel } from "@bolt-issues/core/wire";
import { api } from "../api";
import { createMutation, saved } from "./mutation";
import { LabelChip } from "./chrome";

export function Labels(props: {
	cache: TeamCache;
	writable: boolean;
	filter: (id: string) => void;
}) {
	const [editing, setEditing] = createSignal<SyncedLabel | "new">();
	const counts = createMemo(() => {
		const result = new Map<string, number>();
		for (const id of props.cache.store.openIds)
			for (const label of props.cache.store.byId[id]?.labelIds ?? [])
				result.set(label, (result.get(label) ?? 0) + 1);
		return result;
	});
	return (
		<div class="page-body stack">
			<div class="spread">
				<h2>Team labels</h2>
				<Show when={props.writable}>
					<Button variant="primary" onClick={() => setEditing("new")}>
						New label
					</Button>
				</Show>
			</div>
			<For
				each={props.cache.store.labels}
				fallback={<Empty title="No labels yet" />}
			>
				{(label) => (
					<div class="label-row">
						<button
							type="button"
							onClick={() => props.filter(label.id)}
						>
							<LabelChip label={label} />
						</button>
						<span class="muted truncate">{label.description}</span>
						<button
							class="text-link"
							type="button"
							onClick={() => props.filter(label.id)}
						>
							{counts().get(label.id) ?? 0} open
						</button>
						<Show when={props.writable}>
							<Button
								size="small"
								variant="ghost"
								onClick={() => setEditing(label)}
							>
								Edit
							</Button>
						</Show>
					</div>
				)}
			</For>
			<Show keyed when={editing()}>
				{(label) => (
					<LabelEditor
						cache={props.cache}
						label={label}
						close={() => setEditing(undefined)}
					/>
				)}
			</Show>
		</div>
	);
}
function LabelEditor(props: {
	cache: TeamCache;
	label: SyncedLabel | "new";
	close: () => void;
}) {
	const current = props.label === "new" ? null : props.label;
	const mutation = createMutation();
	function submit(e: SubmitEvent) {
		e.preventDefault();
		const form = new FormData(e.target as HTMLFormElement);
		const input = {
			name: String(form.get("name")).trim(),
			description: String(form.get("description")).trim(),
			color: String(form.get("color")),
		};
		void mutation.run(input, async (options) => {
			if (current)
				saved(
					await api
						.labels({ labelId: current.id })
						.patch(input, options),
				);
			else
				saved(
					await api
						.teams({ team: props.cache.team })
						.labels.post(input, options),
				);
			void props.cache.pull();
			props.close();
		});
	}
	return (
		<Dialog
			title={current ? "Edit label" : "New label"}
			onDismiss={props.close}
			busy={mutation.pending()}
		>
			<form class="editor" onSubmit={submit}>
				<Field
					name="name"
					label="Label name"
					value={current?.name ?? ""}
					maxlength={80}
					required
					autofocus
				/>
				<Field
					name="description"
					label="Description"
					value={current?.description ?? ""}
					maxlength={500}
				/>
				<Field
					name="color"
					label="Color"
					type="color"
					value={current?.color ?? "#3679cf"}
				/>
				<Show when={mutation.error()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						variant="ghost"
						onClick={props.close}
						disabled={mutation.pending()}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending()}
					>
						{current ? "Save label" : "Create label"}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
