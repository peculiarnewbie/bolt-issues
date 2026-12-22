import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
	bill,
	checked,
	freeUpTo,
	largestDatabaseGb,
	sources,
	usageOf,
	type Allowance,
	type Team,
} from "./estimate";
import { SiteFrame, SiteIcon } from "./frame";
import { Limits, PlanBadge } from "./limits";
import { amount, count, money, size } from "./numbers";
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

const each = ({ meter, period }: Allowance) =>
	period ? `${meter.name} a ${period}` : `for ${meter.name}`;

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

const basis = [
	["200", "requests a person makes a day"],
	["10 ms", "of computing for each request"],
	["17", "rows written for each issue change"],
	["1 KB", "kept for each issue change, for a year"],
	["1.5", "Git operations for each push or pull"],
	["1", "new version of each app a day"],
] as const;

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
						<PlanBadge paid={estimate().paid} />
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
				<Limits tools={tools()} team={team()} />
				<details class="basis">
					<summary>How we estimate</summary>
					<dl>
						<For each={basis}>
							{([value, label]) => (
								<div>
									<dt>{label}</dt>
									<dd>{value}</dd>
								</div>
							)}
						</For>
					</dl>
					<p>
						Free also allows 10 ms of computing per request. In a
						local test most took 1 to 8 ms, and the first load of
						300 issues took 25, so a large team can need Paid
						sooner. Email, domains, tax, data kept by apps and
						anything else in your account aren't counted.
					</p>
					<p>
						Cloudflare's prices on{" "}
						{new Intl.DateTimeFormat("en", {
							dateStyle: "long",
							timeZone: "UTC",
						}).format(new Date(checked))}
						:{" "}
						<For each={sources}>
							{([name, href], i) => (
								<>
									{i() ? ", " : ""}
									<a href={href}>{name}</a>
								</>
							)}
						</For>
					</p>
				</details>
			</main>
		</SiteFrame>
	);
}
