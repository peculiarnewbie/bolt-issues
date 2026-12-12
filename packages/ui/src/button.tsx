import type { JSX } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	omit,
	Show,
} from "solid-js";
import * as stylex from "@stylexjs/stylex";
import { announce } from "./announce";
import { ids, styled, type StyleProps } from "./props";
import { colors, edge, font, shape, size, space, tone } from "./tokens.stylex";
import { Spinner } from "./spinner";

// Keyframes can't be imported from another file: StyleX needs them here.
const appear = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

const styles = stylex.create({
	button: {
		position: "relative",
		boxSizing: "border-box",
		fontFamily: "inherit",
		borderWidth: 0,
		paddingBlock: 0,
		cursor: "pointer",
		display: "inline-flex",
		alignItems: "center",
		justifyContent: "center",
		gap: space.tight,
		flexShrink: 0,
		height: size.controlMedium,
		paddingInline: 10,
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		fontWeight: font.labelWeight,
		whiteSpace: "nowrap",
		borderRadius: shape.control,
		backgroundColor: colors.raised,
		// Hover lays the translucent state fill over whatever the variant's
		// own color is.
		backgroundImage: {
			default: "none",
			":hover": `linear-gradient(${colors.hover}, ${colors.hover})`,
		},
		boxShadow: edge.control,
		color: colors.text,
		textDecoration: { default: "none", ":hover": "none" },
		outline: {
			default: null,
			":focus-visible": `2px solid ${colors.focus}`,
		},
		outlineOffset: 2,
	},
	small: { height: size.controlSmall, paddingInline: space.sm },
	large: { height: size.controlLarge, paddingInline: space.md },
	primary: {
		backgroundColor: {
			default: colors.accent,
			":hover": colors.accentHover,
		},
		backgroundImage: { default: "none", ":hover": "none" },
		boxShadow: edge.primary,
		color: colors.accentText,
	},
	// No outline until hovered: for the actions beside a primary button,
	// and for buttons inside a row.
	ghost: {
		backgroundColor: { default: "transparent", ":hover": colors.hover },
		backgroundImage: { default: "none", ":hover": "none" },
		boxShadow: "none",
		color: { default: colors.muted, ":hover": colors.text },
	},
	danger: { color: tone.dangerText },
	// Disabled without the native attribute, so no `:disabled` to style.
	disabled: {
		opacity: 0.42,
		cursor: "not-allowed",
		backgroundImage: { default: "none", ":hover": "none" },
	},
	disabledPrimary: {
		backgroundColor: { default: colors.accent, ":hover": colors.accent },
	},
	disabledGhost: {
		backgroundColor: { default: "transparent", ":hover": "transparent" },
		color: { default: colors.muted, ":hover": colors.muted },
	},
	busy: { cursor: "progress" },
	// The label keeps its box while hidden, so the button doesn't resize.
	content: { display: "inline-flex", alignItems: "center", gap: space.tight },
	contentBusy: { opacity: 0 },
	spinnerBox: {
		position: "absolute",
		inset: 0,
		display: "flex",
		alignItems: "center",
		justifyContent: "center",
		// Work that ends at once never flashes a spinner.
		animationName: {
			default: appear,
			"@media (prefers-reduced-motion: reduce)": "none",
		},
		animationDuration: "150ms",
		animationDelay: "150ms",
		animationFillMode: "backwards",
	},
	hidden: {
		position: "absolute",
		width: 1,
		height: 1,
		margin: -1,
		overflow: "hidden",
		clipPath: "inset(50%)",
		whiteSpace: "nowrap",
	},
});

type Appearance = StyleProps & {
	variant?: "primary" | "secondary" | "ghost" | "danger" | undefined;
	size?: "small" | "medium" | "large" | undefined;
};

export type ButtonProps = Omit<
	JSX.ButtonHTMLAttributes<HTMLButtonElement>,
	"onClick"
> &
	Appearance & {
		/** Keeps disabled actions focusable and explains why they're unavailable. */
		disabledReason?: string | undefined;
		loading?: boolean | undefined;
		/** Returning a promise blocks repeated clicks until it settles. */
		onClick?: ((event: MouseEvent) => unknown) | undefined;
	};

export type LinkButtonProps = JSX.AnchorHTMLAttributes<HTMLAnchorElement> &
	Appearance;

function appearance(props: Appearance, disabled = false, busy = false) {
	const primary = props.variant === "primary";
	const ghost = props.variant === "ghost";
	return stylex.attrs(
		styles.button,
		props.size === "small" && styles.small,
		props.size === "large" && styles.large,
		primary && styles.primary,
		ghost && styles.ghost,
		props.variant === "danger" && styles.danger,
		disabled && styles.disabled,
		disabled && primary && styles.disabledPrimary,
		disabled && ghost && styles.disabledGhost,
		busy && styles.busy,
		props.xstyle,
	);
}

/** External or document navigation. The application owns its router links. */
export function LinkButton(props: LinkButtonProps) {
	const rest = omit(props, "variant", "size", "xstyle", "class", "style");
	return (
		<a
			{...rest}
			{...styled(appearance(props), props)}
			data-variant={props.variant ?? "secondary"}
		/>
	);
}

export function Button(props: ButtonProps) {
	const reasonId = createUniqueId();
	const [pending, setPending] = createSignal(false);
	// Another click can land before Solid commits the signal.
	let running = false;
	const busy = createMemo(() => !!props.loading || pending());
	const reason = () => props.disabled && props.disabledReason;
	createEffect(busy, (isBusy) => {
		if (isBusy) announce("Working");
	});
	const rest = omit(
		props,
		"variant",
		"size",
		"disabled",
		"disabledReason",
		"loading",
		"type",
		"onClick",
		"xstyle",
		"class",
		"style",
		"children",
		"title",
		"aria-describedby",
	);
	return (
		<>
			<button
				{...rest}
				{...styled(appearance(props, !!props.disabled, busy()), props)}
				type={props.type ?? "button"}
				title={reason() || props.title}
				aria-disabled={props.disabled || busy() ? "true" : undefined}
				aria-busy={busy() ? "true" : undefined}
				aria-describedby={ids(
					props["aria-describedby"],
					reason() && reasonId,
				)}
				data-variant={props.variant ?? "secondary"}
				onClick={(event) => {
					if (props.disabled || busy() || running) {
						event.preventDefault();
						event.stopPropagation();
						return;
					}
					const result = props.onClick?.(event);
					if (result instanceof Promise) {
						running = true;
						setPending(true);
						const done = () => {
							running = false;
							setPending(false);
						};
						result.then(done, done);
					}
				}}
			>
				<span
					{...stylex.attrs(
						styles.content,
						busy() && styles.contentBusy,
					)}
				>
					{props.children}
				</span>
				<Show when={busy()}>
					<span
						{...stylex.attrs(styles.spinnerBox)}
						aria-hidden="true"
					>
						<Spinner size="1em" />
					</span>
				</Show>
			</button>
			<Show when={reason()}>
				<span id={reasonId} {...stylex.attrs(styles.hidden)}>
					{reason()}
				</span>
			</Show>
		</>
	);
}
