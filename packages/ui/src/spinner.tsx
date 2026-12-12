import * as stylex from "@stylexjs/stylex";
import { styled, type StyleProps } from "./props";

// Local: StyleX resolves keyframes only within the file.
const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

const styles = stylex.create({
	// A ring in the text color with a gap at the top, turning.
	spinner: {
		display: "inline-block",
		flexShrink: 0,
		boxSizing: "border-box",
		borderRadius: "50%",
		borderWidth: 2,
		borderStyle: "solid",
		borderColor: "currentColor",
		borderTopColor: "transparent",
		animationName: {
			default: spin,
			"@media (prefers-reduced-motion: reduce)": "none",
		},
		animationDuration: "700ms",
		animationTimingFunction: "linear",
		animationIterationCount: "infinite",
		verticalAlign: "middle",
	},
});

/**
 * A spinning ring in the text color, for work in flight: a page or a panel
 * loading. `size` is in px, or any CSS length (`"1em"` sits in a line of
 * text). With a `label` it is announced ("Loading runs"); without one it is
 * hidden from assistive tech, for when the words beside it say it.
 *
 * A Button shows this itself while `loading`: don't put one in a button.
 */
export function Spinner(
	props: StyleProps & {
		size?: number | string | undefined;
		label?: string | undefined;
		class?: string | undefined;
		style?: string | undefined;
	},
) {
	const size = () =>
		typeof props.size === "number"
			? `${props.size}px`
			: (props.size ?? "20px");
	return (
		<span
			{...styled(stylex.attrs(styles.spinner, props.xstyle), props)}
			style={`width:${size()};height:${size()};${props.style ?? ""}`}
			role={props.label ? "status" : undefined}
			aria-label={props.label}
			aria-hidden={props.label ? undefined : "true"}
		/>
	);
}
