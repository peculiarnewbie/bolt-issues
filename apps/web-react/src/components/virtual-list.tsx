import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Renders only the rows in view (plus `overscan`), all `rowHeight` tall.
 * Long lists stay as cheap as short ones.
 */
export function VirtualList<T extends string>(props: {
	items: readonly T[];
	rowHeight: number;
	overscan?: number | undefined;
	children: (item: T) => ReactNode;
}) {
	const viewportRef = useRef<HTMLDivElement>(null);
	const [top, setTop] = useState(0);
	const [height, setHeight] = useState(
		typeof window === "undefined" ? 800 : window.innerHeight,
	);

	useEffect(() => {
		const element = viewportRef.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			setHeight(element.clientHeight || window.innerHeight);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const overscan = props.overscan ?? 8;
	const first = Math.max(0, Math.floor(top / props.rowHeight) - overscan);
	const last = Math.min(
		props.items.length,
		Math.ceil((top + height) / props.rowHeight) + overscan,
	);

	const visible = useMemo(
		() => props.items.slice(first, last),
		[props.items, first, last],
	);

	return (
		<div
			ref={viewportRef}
			className="vlist-viewport"
			onScroll={(event) => setTop(event.currentTarget.scrollTop)}
		>
			<div
				className="vlist-content"
				style={{ height: `${props.items.length * props.rowHeight}px` }}
			>
				{visible.map((item, idx) => {
					const rowIndex = first + idx;
					return (
						<div
							key={item}
							className="vlist-row"
							style={{
								top: `${rowIndex * props.rowHeight}px`,
								height: `${props.rowHeight}px`,
							}}
						>
							{props.children(item)}
						</div>
					);
				})}
			</div>
		</div>
	);
}
