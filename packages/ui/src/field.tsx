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

const styles = stylex.create({
	field: {
		minWidth: 0,
		display: "flex",
		flexDirection: "column",
		gap: space.xs,
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		fontWeight: font.weightRegular,
	},
	label: { fontWeight: font.labelWeight, color: colors.text },
	input: {
		boxSizing: "border-box",
		minWidth: 0,
		fontFamily: "inherit",
		borderWidth: 0,
		paddingBlock: 0,
		height: size.controlLarge,
		paddingInline: space.sm,
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		color: colors.text,
		backgroundColor: colors.field,
		boxShadow: edge.control,
		borderRadius: shape.control,
		"::placeholder": { color: colors.faint },
		outline: {
			default: null,
			":focus-visible": `2px solid ${colors.focus}`,
		},
		outlineOffset: 1,
		// A caller can pass the native `disabled` through to the input.
		opacity: { default: null, ":disabled": 0.42 },
		cursor: { default: null, ":disabled": "not-allowed" },
	},
	textarea: {
		height: "auto",
		minHeight: size.controlLarge,
		paddingBlock: space.tight,
		resize: "vertical",
	},
	// A red ring over the control's own edge.
	invalid: {
		boxShadow: `0 0 0 1px ${tone.dangerBorder}, ${edge.control}`,
	},
	description: {
		margin: 0,
		fontSize: font.smallSize,
		lineHeight: font.smallLine,
		color: colors.muted,
	},
	error: {
		margin: 0,
		fontSize: font.smallSize,
		lineHeight: font.smallLine,
		color: tone.dangerText,
	},
});

/** What a control inside a Field spreads on its focusable element. */
export type FieldControlProps = {
	readonly id: string;
	readonly required: boolean | undefined;
	readonly "aria-labelledby": string;
	readonly "aria-describedby": string | undefined;
	readonly "aria-invalid": "true" | undefined;
	readonly "aria-required": "true" | undefined;
};

type Shared = StyleProps & {
	/** The visible label. Clicking it focuses the control. */
	label: JSX.Element;
	/** Help that's always shown, read out after the label. */
	description?: JSX.Element | undefined;
	/** What's wrong with the value. Shown, and announced when it appears. */
	error?: string | null | false | undefined;
	required?: boolean | undefined;
	class?: JSX.ClassValue | undefined;
	style?: JSX.CSSProperties | string | undefined;
	id?: string | undefined;
	"aria-describedby"?: string | undefined;
};

export type FieldProps =
	| (Shared &
			Omit<
				JSX.InputHTMLAttributes<HTMLInputElement>,
				| "value"
				| "onInput"
				| "children"
				| "class"
				| "required"
				| "style"
				| "aria-describedby"
			> & {
				value?: string | undefined;
				onInput?: ((value: string) => void) | undefined;
				children?: undefined;
			})
	| (Shared & {
			/**
			 * Any other control, such as a Select. Spread what it's given on
			 * the control's focusable element.
			 */
			children: (control: FieldControlProps) => JSX.Element;
	  });

/**
 * A labelled control with optional help and an error.
 *
 * By default it renders a text input. With a function child it
 * labels whatever control that renders. Either way the label, the help and
 * the error are tied to the control, so a screen reader reads all three, and
 * a new error is announced without moving focus.
 */
export function Field(props: FieldProps) {
	const generated = createUniqueId();
	const id = () => props.id || `${generated}-control`;
	// What the browser's own check found (a `required` input left
	// empty), shown as this Field's error instead of the browser's
	// bubble. The page's `error` wins over it.
	const [found, setFound] = createSignal<string | null>(null);
	const error = createMemo(() => props.error || found());
	const invalid = () => !!error();
	// Reading a JSX prop builds it, so it's read once.
	const description = createMemo(() => props.description);
	const control: FieldControlProps = {
		get id() {
			return id();
		},
		get required() {
			return props.required;
		},
		"aria-labelledby": `${generated}-label`,
		get "aria-describedby"() {
			return ids(
				props["aria-describedby"],
				description() != null && `${generated}-description`,
				invalid() && `${generated}-error`,
			);
		},
		get "aria-invalid"() {
			return invalid() ? ("true" as const) : undefined;
		},
		get "aria-required"() {
			return props.required ? ("true" as const) : undefined;
		},
	};
	createEffect(error, (error) => {
		if (error) announce(error, "assertive");
	});
	return (
		<div
			{...styled(stylex.attrs(styles.field, props.xstyle), props)}
			ref={(node) => {
				// `invalid` doesn't bubble, so it's caught on the way down.
				node.addEventListener(
					"invalid",
					(event) => {
						const target = event.target as HTMLInputElement;
						event.preventDefault();
						setFound(target.validationMessage || "Fill this in.");
						// The browser focuses the first invalid control itself
						// only when it shows its bubble.
						if (firstInvalid(target.form) === target)
							target.focus({ preventScroll: false });
					},
					true,
				);
				node.addEventListener("input", () => setFound(null), true);
			}}
		>
			<label
				id={`${generated}-label`}
				for={id()}
				{...stylex.attrs(styles.label)}
			>
				{props.label}
			</label>
			{props.children ? (
				props.children(control)
			) : (
				<TextInput props={props} control={control} />
			)}
			<Show when={description() != null}>
				<p
					id={`${generated}-description`}
					{...stylex.attrs(styles.description)}
				>
					{description()}
				</p>
			</Show>
			<Show when={error()}>
				<p id={`${generated}-error`} {...stylex.attrs(styles.error)}>
					{error()}
				</p>
			</Show>
		</div>
	);
}

/** The form's first control that fails the browser's check. */
function firstInvalid(form: HTMLFormElement | null) {
	return [...(form?.elements ?? [])].find(
		(element) =>
			(element as HTMLInputElement).willValidate &&
			!(element as HTMLInputElement).validity.valid,
	);
}

function TextInput(outer: {
	props: Extract<FieldProps, { children?: undefined }>;
	control: FieldControlProps;
}) {
	const props = outer.props;
	const rest = omit(
		props,
		"label",
		"description",
		"error",
		"required",
		"xstyle",
		"class",
		"style",
		"onInput",
		"children",
		"id",
		"aria-describedby",
	);
	const invalid = createMemo(() => outer.control["aria-invalid"] === "true");
	return (
		<input
			{...rest}
			{...stylex.attrs(styles.input, invalid() && styles.invalid)}
			{...outer.control}
			onInput={(event) => props.onInput?.(event.currentTarget.value)}
		/>
	);
}

/** Use as a Field child. Accepts native textarea attributes and events. */
export function TextArea(
	props: JSX.TextareaHTMLAttributes<HTMLTextAreaElement> & StyleProps,
) {
	const rest = omit(props, "class", "style", "xstyle");
	const invalid = createMemo(() => props["aria-invalid"] === "true");
	return (
		<textarea
			{...rest}
			{...styled(
				stylex.attrs(
					styles.input,
					styles.textarea,
					invalid() && styles.invalid,
					props.xstyle,
				),
				props,
			)}
		/>
	);
}
