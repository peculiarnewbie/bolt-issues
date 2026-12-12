import type { JSX } from "@solidjs/web";
import { createUniqueId, onCleanup, onSettled } from "solid-js";
import * as stylex from "@stylexjs/stylex";
import { colors, edge, font, shape, space } from "./tokens.stylex";
import { Button } from "./button";

const styles = stylex.create({
	box: {
		boxSizing: "border-box",
		width: "min(36rem, calc(100vw - 24px))",
		maxHeight: "84dvh",
		marginBlock: "8dvh auto",
		padding: 0,
		borderWidth: 0,
		backgroundColor: colors.canvas,
		color: colors.text,
		borderRadius: shape.frame,
		boxShadow: edge.panel,
		"::backdrop": { backgroundColor: "rgb(0 0 0 / 36%)" },
	},
	head: {
		display: "flex",
		alignItems: "center",
		justifyContent: "space-between",
		gap: space.sm,
		paddingBlock: space.md,
		paddingInline: space.lg,
		borderBottom: `1px solid ${colors.border}`,
	},
	title: {
		fontSize: font.headingSize,
		fontWeight: font.headingWeight,
		margin: 0,
	},
	body: { padding: space.lg },
});

/** Mount while open. Native modal focus, Escape and focus restoration. */
export function Dialog(props: {
	title: string;
	onDismiss: () => void;
	busy?: boolean;
	children: JSX.Element;
}) {
	const title = createUniqueId();
	let dialog!: HTMLDialogElement;
	onSettled(() => {
		dialog.showModal();
	});
	onCleanup(() => dialog.close());
	return (
		<dialog
			ref={dialog}
			aria-labelledby={title}
			{...stylex.attrs(styles.box)}
			onCancel={(event) => {
				event.preventDefault();
				if (!props.busy) props.onDismiss();
			}}
		>
			<header {...stylex.attrs(styles.head)}>
				<h2 id={title} {...stylex.attrs(styles.title)}>
					{props.title}
				</h2>
				<Button
					variant="ghost"
					size="small"
					aria-label="Dismiss"
					disabled={!!props.busy}
					onClick={props.onDismiss}
				>
					✕
				</Button>
			</header>
			<div {...stylex.attrs(styles.body)}>{props.children}</div>
		</dialog>
	);
}
