import type { Meter } from "./estimate";

export const count = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
export const money = new Intl.NumberFormat("en", {
	style: "currency",
	currency: "USD",
});
const compact = new Intl.NumberFormat("en", {
	notation: "compact",
	maximumFractionDigits: 1,
});
export const size = (gb: number) =>
	gb < 1
		? count.format(Math.ceil(gb * 1000)) + " MB"
		: gb < 1000
			? count.format(gb) + " GB"
			: count.format(gb / 1000) + " TB";
export const amount = (meter: Meter, value: number) =>
	meter.kind === "size" ? size(value) : compact.format(Math.ceil(value));
