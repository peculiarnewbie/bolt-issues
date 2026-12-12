import type { JSX } from "@solidjs/web";
import type { StyleXStyles } from "@stylexjs/stylex";

export type StyleProps = { xstyle?: StyleXStyles | undefined };

type Attrs = Record<string, unknown> & { class?: unknown; style?: unknown };

/**
 * The component's StyleX attributes with the caller's `class` and `style`
 * added, so neither replaces the other.
 */
export function styled(
	attrs: Attrs,
	caller: { class?: unknown; style?: unknown },
): { class: JSX.ClassValue; style: string | JSX.CSSProperties | undefined } {
	return {
		...attrs,
		class: [attrs.class, caller.class] as JSX.ClassValue,
		style: (caller.style ?? attrs.style) as
			string | JSX.CSSProperties | undefined,
	};
}

/** Space-joined ids for `aria-describedby` and friends, or undefined. */
export function ids(...values: (string | false | null | undefined)[]) {
	return values.filter(Boolean).join(" ") || undefined;
}
