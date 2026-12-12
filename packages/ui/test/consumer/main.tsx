import { render } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import * as stylex from "@stylexjs/stylex";
import {
	Button,
	Card,
	Dialog,
	SearchField,
	Field,
	LinkButton,
	PageBar,
	Status,
	TextArea,
} from "@bolt-issues/ui";
import { colors } from "@bolt-issues/ui/tokens.stylex";

const theme = stylex.createTheme(colors, {
	accent: "#2754cc",
	accentText: "#fff",
	accentHover: "#2046a8",
});
const styles = stylex.create({
	host: { backgroundColor: colors.canvas, color: colors.text },
	action: { height: 38 },
});

function Example() {
	const [count, setCount] = createSignal(0);
	const [open, setOpen] = createSignal(false);
	const [query, setQuery] = createSignal("");
	let finish: () => void;
	function save() {
		setCount((n) => n + 1);
		return new Promise<void>((resolve) => {
			finish = resolve;
		});
	}
	return (
		<main {...stylex.attrs(styles.host, theme)}>
			<PageBar
				title="Example"
				meta={<Status tone="success">Online</Status>}
			>
				<Button
					variant="primary"
					class="external"
					xstyle={styles.action}
					onClick={save}
				>
					Save
				</Button>
			</PageBar>
			<button onClick={() => finish()}>Finish</button>
			<LinkButton href="https://example.test/help">Help</LinkButton>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					setCount((n) => n + 1);
				}}
			>
				<Field label="Name" required description="Use a short name." />
				<Field label="Notes" required>
					{(control) => <TextArea {...control} />}
				</Field>
				<Button type="submit">Submit</Button>
				<Button type="submit" disabled disabledReason="Read only">
					Remove
				</Button>
			</form>
			<Card
				title="Directory"
				detail={<Button onClick={() => setOpen(true)}>Search</Button>}
			>
				<Show when={open()}>
					<Dialog
						title="Search directory"
						onDismiss={() => setOpen(false)}
					>
						<SearchField
							autofocus
							label="Find a person"
							value={query()}
							onInput={setQuery}
						/>
					</Dialog>
				</Show>
				<p>{query()}</p>
			</Card>
			<output>{count()}</output>
		</main>
	);
}
render(() => <Example />, document.getElementById("app")!);
