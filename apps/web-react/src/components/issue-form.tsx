import { useState, type FormEvent } from "react";
import { Button, Field, Notice, TextArea } from "../ui";

export type IssueText = { title: string; body: string };

export function IssueForm(props: {
	initial: IssueText;
	pending: boolean;
	error: string;
	onSave: (input: IssueText) => void;
	onCancel: () => void;
}) {
	const [title, setTitle] = useState(props.initial.title);
	const [body, setBody] = useState(props.initial.body);

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		props.onSave({ title: title.trim(), body });
	}

	return (
		<form className="editor" onSubmit={submit}>
			<Field
				label="Title"
				name="title"
				required
				pattern=".*\S.*"
				maxLength={300}
				value={title}
				onInput={setTitle}
			/>
			<Field label="Description">
				{(control) => (
					<TextArea
						{...control}
						name="body"
						rows={6}
						maxLength={100000}
						value={body}
						onChange={(event) => setBody(event.currentTarget.value)}
					/>
				)}
			</Field>
			{props.error && <Notice error>{props.error}</Notice>}
			<div className="actions">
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
