import { createMemo, omit, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import * as stylex from "@stylexjs/stylex";
import { styled, type StyleProps } from "./props";
import { colors, edge, font, shape, space } from "./tokens.stylex";

const styles = stylex.create({
	card: {
		minWidth: 0,
		borderRadius: shape.panel,
		boxShadow: edge.hairline,
	},
	head: {
		display: "flex",
		alignItems: "center",
		justifyContent: "space-between",
		gap: space.sm,
		minHeight: 38,
		paddingInlineStart: {
			default: 14,
			"@media (max-width: 767px)": space.md,
		},
		// A head that ends in a control (a button, or a link drawn as one)
		// gives it as much room on the right as on top, so it follows the
		// rounded corner instead of the title's indent.
		paddingInlineEnd: {
			default: 14,
			":has(> [data-card-detail] > :is(button, [data-button], [role='button']):last-child)": 6,
			"@media (max-width: 767px)": space.md,
		},
		// On a phone a long title wraps rather than ending in an ellipsis,
		// and the detail drops under it when they don't share a line.
		flexWrap: { default: null, "@media (max-width: 767px)": "wrap" },
		// Room around a control in the detail (a 28px button), so it
		// doesn't sit tight against the header's edges.
		paddingBlock: { default: 6, "@media (max-width: 767px)": space.xs },
	},
	title: {
		margin: 0,
		minWidth: 0,
		overflow: "hidden",
		textOverflow: "ellipsis",
		whiteSpace: {
			default: "nowrap",
			"@media (max-width: 767px)": "normal",
		},
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		fontWeight: font.headingWeight,
	},
	detail: {
		display: "flex",
		alignItems: "center",
		gap: space.sm,
		fontSize: font.smallSize,
		lineHeight: font.smallLine,
		color: colors.faint,
	},
	body: {
		paddingInline: { default: 14, "@media (max-width: 767px)": space.md },
		paddingBottom: 10,
	},
	bodyAlone: { paddingTop: 12, paddingBottom: 12 },
});

export function Card(
	props: Omit<JSX.HTMLAttributes<HTMLElement>, "title"> &
		StyleProps & {
			title?: JSX.Element;
			detail?: JSX.Element;
			/** No padding around the children: a table or a chart fills it. */
			flush?: boolean | undefined;
		},
) {
	const title = createMemo(() => props.title);
	const detail = createMemo(() => props.detail);
	const rest = omit(
		props,
		"title",
		"detail",
		"flush",
		"xstyle",
		"class",
		"style",
		"children",
	);
	return (
		<section
			{...rest}
			{...styled(stylex.attrs(styles.card, props.xstyle), props)}
		>
			<Show when={title()}>
				<div data-card-head="" {...stylex.attrs(styles.head)}>
					<h2 {...stylex.attrs(styles.title)}>{title()}</h2>
					<Show when={detail()}>
						<div
							data-card-detail=""
							{...stylex.attrs(styles.detail)}
						>
							{detail()}
						</div>
					</Show>
				</div>
			</Show>
			<Show when={!props.flush} fallback={props.children}>
				<div
					{...stylex.attrs(styles.body, !title() && styles.bodyAlone)}
				>
					{props.children}
				</div>
			</Show>
		</section>
	);
}
