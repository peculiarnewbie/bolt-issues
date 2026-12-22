import type { StateCategory } from "@bolt-issues/core/wire";
import type { JSX } from "@solidjs/web";
import { PRIORITY } from "@bolt-issues/client/views";
import "@bolt-issues/client/styles/glyphs.css";

/** A state's mark, drawn by its category, in the category's color. */
export function StateGlyph(props: {
	category: StateCategory;
	name?: string | undefined;
}) {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 14 14"
			role="img"
			aria-label={props.name ?? props.category}
			class={`glyph ${props.category}`}
		>
			<title>{props.name ?? props.category}</title>
			{stateMark(props.category)}
		</svg>
	);
}

// Plain functions, not Switch/Match: one computation per glyph re-draws the
// mark when its input changes (long lists draw two glyphs a row).
function stateMark(category: StateCategory): JSX.Element {
	switch (category) {
		case "backlog":
			return (
				<circle
					cx="7"
					cy="7"
					r="5.5"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-dasharray="2 2"
				/>
			);
		case "unstarted":
			return (
				<circle
					cx="7"
					cy="7"
					r="5.5"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
				/>
			);
		case "started":
		case "review":
			return (
				<>
					<circle
						cx="7"
						cy="7"
						r="5.5"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
					/>
					<path
						d={
							category === "started"
								? "M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z"
								: "M7 3.5 A3.5 3.5 0 1 1 3.5 7 L7 7 Z"
						}
						fill="currentColor"
					/>
				</>
			);
		case "done":
			return (
				<>
					<circle cx="7" cy="7" r="6.5" fill="currentColor" />
					<path
						d="M3.9 7.3 L6 9.3 L10.1 4.9"
						fill="none"
						stroke="var(--glyph-ink, white)"
						stroke-width="1.9"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</>
			);
		case "canceled":
			return (
				<>
					<circle cx="7" cy="7" r="6.5" fill="currentColor" />
					<path
						d="M4.8 4.8 L9.2 9.2 M9.2 4.8 L4.8 9.2"
						stroke="var(--glyph-ink, white)"
						stroke-width="1.9"
						stroke-linecap="round"
					/>
				</>
			);
		default:
			return null;
	}
}

export function PriorityGlyph(props: { priority: number }) {
	const label = () => PRIORITY[props.priority];
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 14 14"
			role="img"
			aria-label={label()}
			class={props.priority === 1 ? "glyph urgent" : "glyph"}
		>
			<title>{label()}</title>
			{priorityMark(props.priority)}
		</svg>
	);
}

function priorityMark(priority: number): JSX.Element {
	if (priority === 0)
		return (
			<path
				d="M2.5 7h1.5M6.25 7h1.5M10 7h1.5"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
			/>
		);
	if (priority === 1)
		return (
			<>
				<rect
					x="1"
					y="1"
					width="12"
					height="12"
					rx="3"
					fill="currentColor"
				/>
				<path
					d="M7 3.8v3.9M7 9.8v.1"
					stroke="var(--glyph-ink, white)"
					stroke-width="1.6"
					stroke-linecap="round"
				/>
			</>
		);
	if (priority > 1)
		return [0, 1, 2].map((bar) => (
			<rect
				x={1.5 + bar * 4}
				y={9 - bar * 3}
				width="3"
				height={3 + bar * 3}
				rx="1"
				fill="currentColor"
				opacity={bar <= 4 - priority ? 1 : 0.25}
			/>
		));
	return null;
}
