import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import * as stylex from "@stylexjs/stylex";

import type { StyleProps } from "./props";
import { colors, edge, font, shape, size, space } from "./tokens.stylex";

const styles = stylex.create({
	// The ring and the fill are the wrapper's, so the glyph sits inside
	// them; the focus ring follows the input through `:focus-within`.
	root: {
		boxSizing: "border-box",
		minWidth: 0,
		display: "flex",
		alignItems: "center",
		gap: space.tight,
		width: 240,
		maxWidth: "100%",
		height: size.controlMedium,
		paddingInline: space.sm,
		borderRadius: shape.control,
		backgroundColor: colors.field,
		boxShadow: edge.control,
		color: colors.faint,
		outline: {
			default: null,
			":focus-within": `2px solid ${colors.focus}`,
		},
		outlineOffset: 1,
	},
	input: {
		fontFamily: "inherit",
		borderWidth: 0,
		backgroundColor: "transparent",
		padding: 0,
		flexGrow: 1,
		minWidth: 0,
		height: "100%",
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		color: colors.text,
		outline: "none",
		"::placeholder": { color: colors.faint },
	},
});

/**
 * A text input for filtering what's on the page: a magnifier, then the
 * text. It has no visible label, so `label` names it for assistive tech
 * and is the placeholder unless one is given. For a labelled input in a
 * form, use Field.
 */
export function SearchField(
	props: Omit<
		JSX.InputHTMLAttributes<HTMLInputElement>,
		"value" | "onInput" | "type" | "class" | "style"
	> &
		StyleProps & {
			label: string;
			value: string;
			onInput: (value: string) => void;
		},
) {
	const rest = omit(props, "label", "value", "onInput", "xstyle");
	return (
		<label {...stylex.attrs(styles.root, props.xstyle)}>
			<svg
				aria-hidden="true"
				width="14"
				height="14"
				viewBox="0 0 16 16"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
			>
				<circle cx="6.5" cy="6.5" r="5" />
				<path d="m10 10 4.5 4.5" />
			</svg>
			<input
				placeholder={props.label}
				{...rest}
				type="search"
				aria-label={props.label}
				value={props.value}
				onInput={(event) => props.onInput(event.currentTarget.value)}
				{...stylex.attrs(styles.input)}
			/>
		</label>
	);
}
