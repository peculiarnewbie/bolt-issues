import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
	bill,
	checked,
	freeUpTo,
	largestDatabaseGb,
	meters,
	paidPlan,
	sources,
	usageOf,
	type Allowance,
	type Meter,
	type Team,
} from "./estimate";
import { SiteFrame, SiteIcon } from "./frame";
import { modules, toggle, type Tool } from "./services";
import "./pricing.css";

type Slider = {
	key: keyof Team;
	label: string;
	steps: number[];
	/** Where it starts, as a place in `steps`. */
	start: number;
	show?: (value: number) => string;
};

const count = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("en", {
	style: "currency",
	currency: "USD",
});
const size = (gb: number) =>
	gb < 1
		? count.format(Math.ceil(gb * 1000)) + " MB"
		: gb < 1000
			? count.format(gb) + " GB"
			: count.format(gb / 1000) + " TB";
const compact = new Intl.NumberFormat("en", {
	notation: "compact",
	maximumFractionDigits: 1,
});
const amount = (meter: Meter, value: number) =>
	meter.kind === "size" ? size(value) : compact.format(Math.ceil(value));
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const each = ({ meter, period }: Allowance) =>
	period ? `${meter.name} a ${period}` : `for ${meter.name}`;

/** One row for each allowance: Free, Paid, and past that. */
const million = (value: number) =>
	value < 1e6
		? count.format(value)
		: value < 1e9
			? value / 1e6 + " million"
			: value / 1e9 + " billion";
const price = (value: number) =>
	"$" + (value < 0.1 ? value : value.toFixed(2).replace(/\.00$/, ""));
const rows = meters.map((meter) => {
	const computing = meter.key === "cpuMs";
	const limit = (value: number, period: string) =>
		meter.kind === "size"
			? size(value)
			: `${million(value)}${computing ? " ms" : ""} a ${period}`;
	const unit =
		meter.kind === "size"
			? "GB"
			: meter.unit === 1
				? "version a day"
				: million(meter.unit).replace("1 million", "million");
	return {
		meter,
		name: computing ? "Computing time" : capital(meter.name),
		free: meter.separate
			? "Same as Paid"
			: computing
				? "10 ms a request"
				: meter.free === 0
					? "Not available"
					: limit(meter.free!, "day"),
		paid: limit(meter.included, "month"),
		after:
			meter.price === undefined
				? "at most"
				: `then ${price(meter.price)} per ${unit}`,
	};
});

const people: Slider = {
	key: "people",
	label: "People",
	steps: [1, 2, 3, 5, 10, 20, 35, 50, 100, 200, 350, 500],
	start: 4,
};
const sliders: Record<Tool, Slider[]> = {
	issues: [
		{
			key: "changes",
			label: "Changes to issues a day, by people and agents",
			steps: [
				10, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000,
			],
			start: 3,
		},
	],
	git: [
		{
			key: "git",
			label: "Pushes, pulls and clones a day",
			steps: [5, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000],
			start: 2,
		},
		{
			key: "largest",
			label: "Largest repository",
			steps: [0.005, 0.01, 0.02, 0.032, 0.05, 0.1, 0.25, 0.5, 1],
			start: 2,
			show: size,
		},
		{
			key: "code",
			label: "All repositories together",
			steps: [
				0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50,
				100, 250,
			],
			start: 3,
			show: size,
		},
	],
	media: [
		{
			key: "files",
			label: "Stored files",
			steps: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10_000],
			start: 1,
			show: size,
		},
		{
			key: "views",
			label: "File views a day",
			steps: [
				100, 500, 1000, 5000, 10_000, 50_000, 100_000, 500_000,
				1_000_000, 5_000_000,
			],
			start: 2,
		},
	],
	apps: [
		{
			key: "apps",
			label: "Apps used each day",
			steps: [1, 3, 5, 10, 20, 50, 100, 200, 500],
			start: 2,
		},
		{
			key: "calls",
			label: "Requests to their servers a day",
			steps: [
				100, 500, 1000, 5000, 10_000, 50_000, 100_000, 500_000,
				1_000_000, 5_000_000,
			],
			start: 2,
		},
	],
};
const start = Object.fromEntries(
	[people, ...Object.values(sliders).flat()].map((slider) => [
		slider.key,
		slider.steps[slider.start],
	]),
) as Team;

/** One repository can't be larger than all of them. */
function set(team: Team, key: keyof Team, value: number): Team {
	const next = { ...team, [key]: value };
	const git = Object.fromEntries(sliders.git.map((s) => [s.key, s.steps]));
	if (next.largest > next.code) {
		if (key === "largest")
			next.code = git.code!.find((step) => step >= value)!;
		else next.largest = git.largest!.findLast((step) => step <= value)!;
	}
	return next;
}

export default function Pricing() {
	const [tools, setTools] = createSignal<Tool[]>(["issues", "git"]);
	const [team, setTeam] = createSignal(start);
	const usage = createMemo(() => usageOf(tools(), team()));
	const estimate = createMemo(() => bill(usage()));
	const database = () => usage().databaseGb;
	const isOver = (meter: Meter) =>
		estimate().over.some((item) => item.meter === meter);
	const range = (slider: Slider) => {
		const show = slider.show ?? count.format;
		const place = () => slider.steps.indexOf(team()[slider.key]);
		const last = slider.steps.length - 1;
		const percent = (step: number) => `${(step / last) * 100}%`;
		// Where this slider alone would end Workers Free. Apps are never on it.
		const free = createMemo(() =>
			freeUpTo(tools(), team(), slider.key, slider.steps),
		);
		const matters = () => free() < last && !sliders.apps.includes(slider);
		return (
			<label class="slider">
				<span>{slider.label}</span>
				<output>{show(team()[slider.key])}</output>
				<input
					type="range"
					min="0"
					max={last}
					value={place()}
					aria-label={slider.label}
					aria-valuetext={show(team()[slider.key])}
					data-over={
						matters() && place() > free() ? "yes" : undefined
					}
					style={{
						"--at": percent(place()),
						"--free": matters() ? percent(free()) : "100%",
					}}
					onInput={(event) => {
						const value =
							slider.steps[Number(event.currentTarget.value)]!;
						setTeam((now) => set(now, slider.key, value));
					}}
				/>
				<Show when={matters()}>
					<small>
						Workers Free up to {show(slider.steps[free()]!)}
					</small>
				</Show>
			</label>
		);
	};
	return (
		<SiteFrame title="Pricing">
			<main class="site-width pricing">
				<header>
					<h1>Kuau is free. Your only bill is from Cloudflare.</h1>
					<p>
						There is no Kuau plan, no price per person and nothing
						to pay us. It runs in your own Cloudflare account, so
						you pay Cloudflare its normal rates for what it uses.
						For a small team, that is often nothing.
					</p>
				</header>
				<div class="estimate">
					<form
						aria-label="Your use"
						onSubmit={(event) => event.preventDefault()}
					>
						<fieldset class="team">
							<legend>Your team</legend>
							{range(people)}
						</fieldset>
						<For each={modules}>
							{({ tool, name, icon }) => {
								const on = () => tools().includes(tool);
								return (
									<fieldset
										class="tool"
										data-tool={tool}
										data-on={on() ? "yes" : "no"}
									>
										<legend class="tool-name">
											<label>
												<SiteIcon name={icon} />
												{name}
												<input
													type="checkbox"
													role="switch"
													checked={on()}
													onChange={() =>
														setTools((now) =>
															toggle(now, tool),
														)
													}
												/>
											</label>
										</legend>
										<div class="tool-sliders" inert={!on()}>
											<div>
												<For each={sliders[tool]}>
													{(slider) => range(slider)}
												</For>
											</div>
										</div>
									</fieldset>
								);
							}}
						</For>
						<p class="running-total" aria-hidden="true">
							<strong>{money.format(estimate().total)}</strong> a
							month, on Workers{" "}
							{estimate().paid ? "Paid" : "Free"}
						</p>
					</form>
					<section class="bill" aria-labelledby="bill-title">
						<h2 id="bill-title">Your Cloudflare bill</h2>
						<p class="bill-total" role="status">
							<strong>{money.format(estimate().total)}</strong> a
							month, estimated
						</p>
						<div
							class="plans"
							data-paid={estimate().paid ? "yes" : "no"}
						>
							<span>Workers Free, $0</span>
							<span>Workers Paid, ${paidPlan}</span>
						</div>
						<div class="bill-plan">
							<Show
								when={estimate().paid}
								fallback={
									<p>
										This fits Workers Free, which never
										charges: at a limit, it stops.{" "}
										{estimate().total > 0 &&
											"What you pay is for files on R2, the same on both plans."}
									</p>
								}
							>
								<p>You need Workers Paid, because Free has:</p>
								<ul>
									<For
										each={estimate().over}
										keyed={(item) => item.meter.key}
									>
										{(item) => (
											<li>
												{item().allowed
													? `${amount(item().meter, item().allowed)} ${each(item())}. You use ${amount(item().meter, item().used)}.`
													: "no Apps."}
											</li>
										)}
									</For>
								</ul>
							</Show>
						</div>
						<ul class="bill-lines">
							<li>
								<span>
									{estimate().paid
										? "Workers Paid plan"
										: "Workers Free plan"}
								</span>
								<span>{money.format(estimate().plan)}</span>
							</li>
							<For
								each={estimate().lines}
								keyed={(line) => line.service}
							>
								{(line) => (
									<li>
										<span>
											{line().service}
											<small>
												{amount(
													line().closest.meter,
													line().closest.used,
												)}{" "}
												of{" "}
												{amount(
													line().closest.meter,
													line().closest.allowed,
												)}{" "}
												{each(line().closest)}
											</small>
											<i
												class="meter"
												data-over={
													line().closest.used >
													line().closest.allowed
														? "yes"
														: "no"
												}
												style={{
													"--share": Math.min(
														1,
														line().closest.used /
															line().closest
																.allowed,
													),
												}}
											/>
										</span>
										<span>{money.format(line().cost)}</span>
									</li>
								)}
							</For>
							<li class="ours">
								<span>
									Kuau
									<small>Open source, MIT license</small>
								</span>
								<span>{money.format(0)}</span>
							</li>
						</ul>
						<Show when={database() > largestDatabaseGb}>
							<p class="bill-warning">
								One database holds {largestDatabaseGb} GB at
								most. At this pace you reach that in about{" "}
								{Math.max(
									1,
									Math.floor(
										(largestDatabaseGb / database()) * 12,
									),
								)}{" "}
								months.
							</p>
						</Show>
						<Link to="/docs/$topic" params={{ topic: "deploy" }}>
							<SiteIcon name="cloud" />
							Deploy it to your account
						</Link>
					</section>
				</div>
				<section class="limits" aria-labelledby="limits-title">
					<h2 id="limits-title">
						What changes at ${paidPlan} a month
					</h2>
					<p>
						Workers Free stops at its limits. Daily ones start again
						at midnight UTC, and a full database or repository takes
						no more until you make room. Workers Paid keeps going
						and charges for what's past its allowance.
					</p>
					<table data-paid={estimate().paid ? "yes" : "no"}>
						<thead>
							<tr>
								<th scope="col">Allowance</th>
								<th scope="col">Workers Free</th>
								<th scope="col">Workers Paid</th>
							</tr>
						</thead>
						<tbody>
							<For each={rows}>
								{(row) => (
									<tr
										data-over={
											isOver(row.meter) ? "yes" : "no"
										}
									>
										<th scope="row">
											{row.name}
											<small>{row.meter.service}</small>
										</th>
										<td>{row.free}</td>
										<td>
											{row.paid}
											<small>{row.after}</small>
										</td>
									</tr>
								)}
							</For>
						</tbody>
					</table>
					<ul>
						<li>
							<strong>Deploy again after you upgrade.</strong>{" "}
							Cloudflare keeps the 10 ms limit on anything
							deployed before.
						</li>
						<li>
							Paid includes fewer Git operations and live requests
							a month than Free allows if you use all of it every
							day. Past that it charges instead of stopping.
						</li>
						<li>
							Files are on R2, a separate subscription you add to
							your account. It charges past its allowance on Free
							too.
						</li>
					</ul>
				</section>
				<div class="small-print">
					<section>
						<h2>How this is worked out</h2>
						<p>
							Cloudflare's list prices and limits, checked on{" "}
							{new Intl.DateTimeFormat("en", {
								dateStyle: "long",
								timeZone: "UTC",
							}).format(new Date(checked))}
							. A month is 30 days, all as busy as the one you
							set. We guess on the high side:
						</p>
						<ul>
							<li>
								Each person makes 200 requests a day. Each takes
								10 ms of computing and reads 100 database rows.
							</li>
							<li>
								Each change to an issue writes 17 rows, keeps 1
								KB and is fetched by everyone with that team
								open, up to 20 people. The database is a year of
								those.
							</li>
							<li>
								Each push, pull or clone counts as 1.5 Git
								operations, because of the short-lived
								credentials it uses.
							</li>
							<li>
								Each app gets one new version a day, and each
								request to its server runs for 0.1 seconds.
							</li>
						</ul>
					</section>
					<section>
						<h2>What to watch</h2>
						<ul>
							<li>
								Free's 10 ms of computing a request isn't in the
								estimate. In a local test, everyday requests
								took 1 to 8 ms with the database included, and
								loading a team of 300 issues for the first time
								took 25. A large team, or merging a large pull
								request, can need Workers Paid sooner.
							</li>
							<li>
								Anything else in the same Cloudflare account
								shares these allowances.
							</li>
							<li>
								Sign-in emails, domains, tax and what apps keep
								in their own databases aren't included.
							</li>
							<li>
								Free allows 1,000 repositories. On Paid,
								Cloudflare plans to charge for each one past
								100,000.
							</li>
						</ul>
						<p>
							Cloudflare's own pages:{" "}
							<For each={sources}>
								{([name, href], i) => (
									<>
										{i() ? ", " : ""}
										<a href={href}>{name}</a>
									</>
								)}
							</For>
							.
						</p>
					</section>
				</div>
			</main>
		</SiteFrame>
	);
}
