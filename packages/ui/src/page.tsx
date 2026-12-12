import type { JSX } from "@solidjs/web";
import { createMemo } from "solid-js";
import * as stylex from "@stylexjs/stylex";
import { colors, font, shape, size, space, tone } from "./tokens.stylex";

const styles = stylex.create({
	bar: {
		display: "flex",
		alignItems: "center",
		flexShrink: 0,
		columnGap: space.sm,
		minHeight: size.bar,
		paddingInlineStart: space.lg,
		paddingInlineEnd: space.md,
		borderBottomWidth: 1,
		borderBottomStyle: "solid",
		borderBottomColor: colors.border,
		width: "100%",
		boxSizing: "border-box",
		paddingBlock: space.sm,
		rowGap: space.sm,
		flexWrap: "wrap",
	},
	lead: {
		display: "flex",
		alignItems: "center",
		flexWrap: "wrap",
		minWidth: 0,
		gap: space.sm,
		flex: "1 1 auto",
	},
	title: {
		margin: 0,
		minWidth: 0,
		whiteSpace: "nowrap",
		overflow: "hidden",
		textOverflow: "ellipsis",
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		fontWeight: font.headingWeight,
		color: colors.text,
	},
	end: {
		display: "flex",
		alignItems: "center",
		flexWrap: "wrap",
		gap: space.sm,
		marginInlineStart: "auto",
	},
	empty: {
		display: "flex",
		flexDirection: "column",
		alignItems: "center",
		gap: space.sm,
		paddingBlock: 64,
		paddingInline: space.xl,
		textAlign: "center",
	},
	emptyTitle: { margin: 0, fontWeight: font.labelWeight, color: colors.text },
	emptyBody: {
		display: "flex",
		flexDirection: "column",
		alignItems: "center",
		gap: space.md,
		maxWidth: 420,
		color: colors.muted,
	},
	notice: {
		paddingBlock: space.sm,
		paddingInline: space.md,
		borderRadius: shape.control,
		backgroundColor: colors.surfaceMuted,
		color: colors.text,
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		overflowWrap: "anywhere",
	},
	warning: { backgroundColor: tone.warningSurface, color: tone.warningText },
	error: { backgroundColor: tone.dangerSurface, color: tone.dangerText },
});

/** Hosts pass their own router links as the parent, and actions as children. */
export function PageBar(props: {
	title: string;
	heading?: boolean;
	parent?: JSX.Element;
	meta?: JSX.Element;
	children?: JSX.Element;
}) {
	return (
		<header {...stylex.attrs(styles.bar)}>
			<div {...stylex.attrs(styles.lead)}>
				{props.parent}
				{props.heading === false ? (
					<span {...stylex.attrs(styles.title)}>{props.title}</span>
				) : (
					<h1 {...stylex.attrs(styles.title)}>{props.title}</h1>
				)}
				{props.meta}
			</div>
			<div {...stylex.attrs(styles.end)}>{props.children}</div>
		</header>
	);
}

export function Empty(props: { title: string; children?: JSX.Element }) {
	return (
		<div {...stylex.attrs(styles.empty)}>
			<p {...stylex.attrs(styles.emptyTitle)}>{props.title}</p>
			<div {...stylex.attrs(styles.emptyBody)}>{props.children}</div>
		</div>
	);
}

export function Notice(props: {
	children: JSX.Element;
	error?: boolean | undefined;
	tone?: "warning" | undefined;
}) {
	const warning = createMemo(() => props.tone === "warning");
	return (
		<div
			role={props.error ? "alert" : "status"}
			{...stylex.attrs(
				styles.notice,
				warning() && styles.warning,
				props.error && styles.error,
			)}
		>
			{props.children}
		</div>
	);
}
