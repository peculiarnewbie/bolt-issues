import { Button, Field, TextArea, Notice } from "@bolt-issues/ui";
import { createSignal, Show, untrack } from "solid-js";

export type IssueText = { title: string; body: string };

export function IssueForm(props: {
	initial: IssueText;
	pending: boolean;
	error: string;
	onSave: (input: IssueText) => void;
	onCancel: () => void;
}) {
	// Keep the draft through a failed request and any simultaneous sync pull.
	const [title, setTitle] = createSignal(untrack(() => props.initial.title));
	const [body, setBody] = createSignal(untrack(() => props.initial.body));
	function submit(event: SubmitEvent) {
		event.preventDefault();
		props.onSave({ title: title().trim(), body: body() });
	}
	return (
		<form class="editor" onSubmit={submit}>
			<Field
				label="Title"
				name="title"
				required
				pattern=".*\S.*"
				maxlength={300}
				value={title()}
				onInput={setTitle}
			/>
			<Field label="Description">
				{(control) => (
					<TextArea
						{...control}
						name="body"
						rows={6}
						maxlength={100000}
						value={body()}
						onInput={(event) => setBody(event.currentTarget.value)}
					/>
				)}
			</Field>
			<Show when={props.error}>
				<Notice error>{props.error}</Notice>
			</Show>
			<div class="actions">
				<Button variant="primary" loading={props.pending} type="submit">
					Save changes
				</Button>
				<Button
					variant="ghost"
					disabled={props.pending}
					onClick={props.onCancel}
				>
					Cancel
				</Button>
			</div>
		</form>
	);
}
