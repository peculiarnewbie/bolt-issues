import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import * as stylex from "@stylexjs/stylex";
import { styled, type StyleProps } from "./props";
import { colors, edge, font, shape, space, tone } from "./tokens.stylex";

const styles = stylex.create({
	tag: {
		flexShrink: 0,
		display: "inline-flex",
		alignItems: "center",
		gap: space.xs,
		boxSizing: "border-box",
		height: 18,
		paddingInline: 5,
		borderRadius: shape.tag,
		backgroundColor: colors.surfaceMuted,
		boxShadow: edge.hairline,
		color: colors.muted,
		fontSize: font.microSize,
		lineHeight: 1,
		fontWeight: font.labelWeight,
		whiteSpace: "nowrap",
	},
	info: { color: tone.infoText },
	success: { color: tone.successText },
	warning: { color: tone.warningText },
	danger: { color: tone.dangerText },
	status: {
		display: "inline-flex",
		alignItems: "center",
		gap: space.tight,
		minWidth: 0,
		fontSize: font.smallSize,
		lineHeight: font.smallLine,
		color: colors.muted,
		whiteSpace: "nowrap",
	},
	dot: {
		flexShrink: 0,
		width: 6,
		height: 6,
		borderRadius: "50%",
		backgroundColor: colors.faint,
	},
	dotInfo: { backgroundColor: tone.infoText },
	dotSuccess: { backgroundColor: tone.successText },
	dotWarning: { backgroundColor: tone.warningText },
	dotDanger: { backgroundColor: tone.dangerText },
});

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

type SpanProps = JSX.HTMLAttributes<HTMLSpanElement> & StyleProps;

/**
 * A small label on a thing: its kind, a state, a category. Neutral by
 * default; a `tone` colors the words when the state matters. For a state
 * with a few words beside it, use Status.
 */
export function Tag(props: SpanProps & { tone?: Tone | undefined }) {
	const rest = omit(props, "tone", "xstyle", "class", "style", "children");
	return (
		<span
			{...rest}
			{...styled(
				stylex.attrs(
					styles.tag,
					props.tone === "info" && styles.info,
					props.tone === "success" && styles.success,
					props.tone === "warning" && styles.warning,
					props.tone === "danger" && styles.danger,
					props.xstyle,
				),
				props,
			)}
		>
			{props.children}
		</span>
	);
}

/**
 * A colored dot and a few words: "Synced 9 min ago", "Building". The dot
 * carries the state and the words stay grey, so a column of them is calm.
 */
export function Status(props: SpanProps & { tone?: Tone | undefined }) {
	const rest = omit(props, "tone", "xstyle", "class", "style", "children");
	return (
		<span
			{...rest}
			{...styled(stylex.attrs(styles.status, props.xstyle), props)}
		>
			<span
				aria-hidden="true"
				{...stylex.attrs(
					styles.dot,
					props.tone === "info" && styles.dotInfo,
					props.tone === "success" && styles.dotSuccess,
					props.tone === "warning" && styles.dotWarning,
					props.tone === "danger" && styles.dotDanger,
				)}
			/>
			{props.children}
		</span>
	);
}
