import { createMemo, createSignal, For, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import * as stylex from "@stylexjs/stylex";

const styles = stylex.create({
	viewport: { overflowY: "auto", height: "100%", contain: "strict" },
	content: { position: "relative" },
	row: { position: "absolute", left: 0, right: 0 },
});

/**
 * Renders only the rows in view (plus `overscan`), all `rowHeight` tall.
 * Long lists stay as cheap as short ones. Items should be stable keys
 * (ids): a row's DOM is reused while its key stays in view.
 */
export function VirtualList<T>(props: {
	items: readonly T[];
	rowHeight: number;
	overscan?: number;
	children: (item: T) => JSX.Element;
}) {
	const [top, setTop] = createSignal(0);
	const [height, setHeight] = createSignal(
		typeof window === "undefined" ? 800 : window.innerHeight,
	);
	const visible = createMemo(() => {
		const overscan = props.overscan ?? 8;
		const first = Math.max(
			0,
			Math.floor(top() / props.rowHeight) - overscan,
		);
		const last = Math.min(
			props.items.length,
			Math.ceil((top() + height()) / props.rowHeight) + overscan,
		);
		return props.items.slice(first, last);
	});
	const index = createMemo(
		() => new Map(props.items.map((item, at) => [item, at])),
	);

	// Cleanup belongs to the component, not the ref callback (Solid 2).
	let observer: ResizeObserver | undefined;
	onCleanup(() => observer?.disconnect());
	const watch = (element: HTMLDivElement) => {
		observer = new ResizeObserver(() => setHeight(element.clientHeight));
		observer.observe(element);
	};

	return (
		<div
			ref={watch}
			{...stylex.attrs(styles.viewport)}
			onScroll={(event) => setTop(event.currentTarget.scrollTop)}
		>
			<div
				{...stylex.attrs(styles.content)}
				style={{ height: `${props.items.length * props.rowHeight}px` }}
			>
				<For each={visible()}>
					{(item) => (
						<div
							{...stylex.attrs(styles.row)}
							style={{
								top: `${(index().get(item) ?? 0) * props.rowHeight}px`,
								height: `${props.rowHeight}px`,
							}}
						>
							{props.children(item)}
						</div>
					)}
				</For>
			</div>
		</div>
	);
}
