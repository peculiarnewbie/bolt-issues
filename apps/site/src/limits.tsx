import { createMemo, createSignal, For, Show } from "solid-js";
import {
	bill,
	busier,
	meters,
	monthly,
	paidPlan,
	usageOf,
	type Meter,
	type Team,
} from "./estimate";
import { amount, count, money, size } from "./numbers";
import type { Tool } from "./services";
import "./limits.css";

/**
 * Every lane has its own unit, so each is drawn against its own Free limit:
 * that is where they all line up. A log scale, from 1% of it to 1,000 times.
 */
const place = (ratio: number) =>
	`${Math.min(1, Math.max(0, (Math.log10(ratio) + 2) / 5)) * 100}%`;
const ticks = [
	["1%", 0.01],
	["10%", 0.1],
	["10×", 10],
	["100×", 100],
] as const;

const names: Partial<Record<Meter["key"], string>> = {
	requests: "Requests",
	cpuMs: "Computing",
	rowsRead: "Rows read",
	rowsWritten: "Rows written",
	databaseGb: "Database",
	objectRequests: "Live updates",
	objectGbs: "App memory",
	gitOperations: "Git operations",
	gitGb: "All repositories",
	largestRepoGb: "Largest repository",
	dynamicWorkers: "App versions",
};
const lanes = meters.filter((meter) => names[meter.key]);

/**
 * Free limits computing by the request, not the day. Every request it allows,
 * each at that limit, is the most a day can have.
 */
const freeLimit = (meter: Meter) =>
	meter.key === "cpuMs" ? 100_000 * 10 : meter.free;
const units: Partial<Record<Meter["key"], string>> = {
	cpuMs: " ms",
	objectGbs: " GB-s",
};
const per = (meter: Meter, value: number, period: "day" | "mo") =>
	amount(meter, value) +
	(units[meter.key] ?? "") +
	(meter.kind === "count" ? `/${period}` : "");
const price = (meter: Meter) => {
	if (meter.price === undefined) return "";
	const each =
		meter.kind === "size"
			? "/GB"
			: meter.unit === 1
				? " each"
				: "/" + amount(meter, meter.unit).replace("1M", "M");
	return `+$${meter.price < 0.1 ? meter.price : meter.price.toFixed(2)}${each}`;
};

/** Which plan it is. It follows the estimate, so it isn't a control. */
export function PlanBadge(props: { paid: boolean }) {
	return (
		<span class="plan-badge" data-paid={props.paid ? "yes" : "no"}>
			<span aria-hidden={props.paid ? "true" : "false"}>
				Workers Free
			</span>
			<span aria-hidden={props.paid ? "false" : "true"}>
				Workers Paid
			</span>
		</span>
	);
}

const steps = [1, 1.5, 2, 3, 5, 7, 10, 15, 20, 30, 50, 100];

export function Limits(props: { tools: readonly Tool[]; team: Team }) {
	const [step, setStep] = createSignal(0);
	const usage = createMemo(() =>
		usageOf(props.tools, busier(props.team, steps[step()]!)),
	);
	const estimate = createMemo(() => bill(usage()));
	const paid = () => estimate().paid;
	const shown = createMemo(() => lanes.filter((meter) => usage()[meter.key]));

	const lane = (meter: Meter) => {
		// Apps have no Free limit to line up with, and only show on Paid.
		const free = freeLimit(meter);
		const limit = free ? monthly(meter, free) : meter.included / 10;
		const included = meter.included / limit;
		const used = () => usage()[meter.key];
		const position = () => place(used() / limit);
		const past = () => estimate().over.some((item) => item.meter === meter);
		const exact = () => {
			const daily = !paid() && meter.kind === "count";
			const show = (value: number) =>
				meter.kind === "size"
					? size(value)
					: count.format(Math.ceil(value));
			return `${show(daily ? used() / 30 : used())} of ${show(
				paid() ? meter.included : free!,
			)}${meter.kind === "count" ? (daily ? " a day" : " a month") : ""}`;
		};
		return (
			<li
				class="lane"
				data-past={past() ? "yes" : "no"}
				data-billed={paid() && used() > meter.included ? "yes" : "no"}
				style={{
					"--used": position(),
					"--shift": Number.parseFloat(position()),
					"--end": place(paid() ? included : 1),
				}}
			>
				<b>
					{names[meter.key]}
					<small>{meter.service + (free ? "" : ", Paid only")}</small>
				</b>
				<div class="track">
					<Show when={meter.price !== undefined}>
						<i class="billed" />
					</Show>
					<i class="included" />
					<Show when={free}>
						<i class="gate" />
					</Show>
					<i class="dot" />
					<span class="tip">{exact()}</span>
					<span class="end">
						{paid()
							? per(meter, meter.included, "mo")
							: meter.key === "cpuMs"
								? "10 ms/request"
								: per(meter, free!, "day")}
					</span>
					<span class="price" aria-hidden={paid() ? "false" : "true"}>
						{price(meter)}
					</span>
				</div>
			</li>
		);
	};

	return (
		<section
			class="limits"
			aria-labelledby="limits-title"
			data-paid={paid() ? "yes" : "no"}
			ref={(section) => {
				// The dots run out to their places when it's first seen.
				const seen = new IntersectionObserver(
					([entry]) => {
						if (!entry!.isIntersecting) return;
						section.dataset.seen = "yes";
						seen.disconnect();
					},
					{ threshold: 0.2 },
				);
				seen.observe(section);
			}}
		>
			<header>
				<h2 id="limits-title">See where Free runs out</h2>
				<p class="limits-plan" role="status">
					<PlanBadge paid={paid()} />
					<strong>{money.format(estimate().total)}</strong>
				</p>
			</header>
			<label class="busier">
				<span>Get busier</span>
				<input
					type="range"
					min="0"
					max={steps.length - 1}
					value={step()}
					aria-label="Get busier"
					aria-valuetext={`${steps[step()]} times as busy`}
					style={{
						"--at": `${(step() / (steps.length - 1)) * 100}%`,
					}}
					onInput={(event) =>
						setStep(Number(event.currentTarget.value))
					}
				/>
				<output>{steps[step()]}×</output>
			</label>
			<div class="lanes">
				<div class="axis" aria-hidden="true">
					<For each={ticks}>
						{([label, ratio]) => (
							<span style={{ left: place(ratio) }}>{label}</span>
						)}
					</For>
					<strong style={{ left: place(1) }}>Free limit</strong>
				</div>
				<ul>
					<For each={shown()}>{lane}</For>
				</ul>
			</div>
			<footer>
				<span class="key-dot">You</span>
				<span class="key-included">
					{paid() ? `In the $${paidPlan}` : "Free"}
				</span>
				<span class="key-billed">
					{paid() ? "Billed" : "Needs Paid"}
				</span>
				<Show when={paid()}>
					<em>Upgrading? Deploy again to lift the old limits.</em>
				</Show>
			</footer>
		</section>
	);
}
