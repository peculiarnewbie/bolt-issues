import type { TeamStore } from "@bolt-issues/client/store";
import { openLabelCounts } from "@bolt-issues/client/views";
import type { SyncedLabel } from "@bolt-issues/core/wire";
import { useMemo, useState, type FormEvent } from "react";
import { api, saved, useMutation } from "../hooks";
import { Button, Dialog, Empty, Field, Notice } from "../ui";
import { LabelChip } from "./chrome";

export function Labels(props: {
	team: string;
	store: TeamStore;
	pull: () => Promise<void>;
	writable: boolean;
	filter: (id: string) => void;
}) {
	const [editing, setEditing] = useState<SyncedLabel | "new" | undefined>();
	const counts = useMemo(() => openLabelCounts(props.store), [props.store]);

	return (
		<div className="page-body stack">
			<div className="spread">
				<h2>Team labels</h2>
				{props.writable && (
					<Button variant="primary" onClick={() => setEditing("new")}>
						New label
					</Button>
				)}
			</div>
			{props.store.labels.length === 0 ? (
				<Empty title="No labels yet" />
			) : (
				props.store.labels.map((label) => (
					<div key={label.id} className="label-row">
						<button
							type="button"
							onClick={() => props.filter(label.id)}
						>
							<LabelChip label={label} />
						</button>
						<span className="muted truncate">
							{label.description}
						</span>
						<button
							className="text-link"
							type="button"
							onClick={() => props.filter(label.id)}
						>
							{counts.get(label.id) ?? 0} open
						</button>
						{props.writable && (
							<Button
								size="small"
								variant="ghost"
								onClick={() => setEditing(label)}
							>
								Edit
							</Button>
						)}
					</div>
				))
			)}
			{editing && (
				<LabelEditor
					key={editing === "new" ? "new" : editing.id}
					team={props.team}
					pull={props.pull}
					label={editing}
					close={() => setEditing(undefined)}
				/>
			)}
		</div>
	);
}

function LabelEditor(props: {
	team: string;
	pull: () => Promise<void>;
	label: SyncedLabel | "new";
	close: () => void;
}) {
	const current = props.label === "new" ? null : props.label;
	const mutation = useMutation();

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const input = {
			name: String(form.get("name")).trim(),
			description: String(form.get("description")).trim(),
			color: String(form.get("color")),
		};
		void mutation.run(input, async (options) => {
			if (current) {
				saved(await api.updateLabel(current.id, input, options));
			} else {
				saved(await api.createLabel(props.team, input, options));
			}
			void props.pull();
			props.close();
		});
	}

	return (
		<Dialog
			title={current ? "Edit label" : "New label"}
			onDismiss={props.close}
			busy={mutation.pending}
		>
			<form className="editor" onSubmit={submit}>
				<Field
					name="name"
					label="Label name"
					defaultValue={current?.name ?? ""}
					maxLength={80}
					required
					autoFocus
				/>
				<Field
					name="description"
					label="Description"
					defaultValue={current?.description ?? ""}
					maxLength={500}
				/>
				<Field
					name="color"
					label="Color"
					type="color"
					defaultValue={current?.color ?? "#3679cf"}
				/>
				{mutation.error && <Notice error>{mutation.error}</Notice>}
				<div className="actions">
					<Button
						variant="ghost"
						onClick={props.close}
						disabled={mutation.pending}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={mutation.pending}
					>
						{current ? "Save label" : "Create label"}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
