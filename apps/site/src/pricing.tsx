import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
	bill,
	checked,
	paidPlan,
	sources,
	usageOf,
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

const count = new Intl.NumberFormat("en");
const money = new Intl.NumberFormat("en", {
	style: "currency",
	currency: "USD",
});
const list = new Intl.ListFormat("en");
const size = (gb: number) =>
	gb < 1
		? count.format(gb * 1000) + " MB"
		: gb < 1000
			? count.format(gb) + " GB"
			: count.format(gb / 1000) + " TB";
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
			key: "code",
			label: "Size of all repositories",
			steps: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250],
			start: 1,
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

const used = (share: number) =>
	share > 1
		? "Past the allowance"
		: share < 0.01
			? "Under 1% of the allowance"
			: Math.round(share * 100) + "% of the allowance";

export default function Pricing() {
	const [tools, setTools] = createSignal<Tool[]>(["issues", "git"]);
	const [team, setTeam] = createSignal(start);
	const estimate = createMemo(() => bill(usageOf(tools(), team())));
	const range = (slider: Slider) => {
		const show = slider.show ?? count.format;
		const place = () => slider.steps.indexOf(team()[slider.key]);
		return (
			<label class="slider">
				<span>{slider.label}</span>
				<output>{show(team()[slider.key])}</output>
				<input
					type="range"
					min="0"
					max={slider.steps.length - 1}
					value={place()}
					aria-label={slider.label}
					aria-valuetext={show(team()[slider.key])}
					style={{
						"--at": `${(place() / (slider.steps.length - 1)) * 100}%`,
					}}
					onInput={(event) => {
						const value =
							slider.steps[Number(event.currentTarget.value)]!;
						setTeam((now) => ({ ...now, [slider.key]: value }));
					}}
				/>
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
							month to Cloudflare
						</p>
					</form>
					<section class="bill" aria-labelledby="bill-title">
						<h2 id="bill-title">Your Cloudflare bill</h2>
						<p class="bill-total" role="status">
							<strong>{money.format(estimate().total)}</strong> a
							month, estimated
						</p>
						<p class="bill-plan">
							<Show
								when={estimate().paid}
								fallback="This fits Cloudflare's Workers Free plan."
							>
								This needs Cloudflare's Workers Paid plan for{" "}
								{list.format(estimate().reasons)}.
							</Show>
						</p>
						<ul>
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
											<small>{used(line().share)}</small>
											<i
												class="meter"
												data-over={
													line().share > 1
														? "yes"
														: "no"
												}
												style={{
													"--share": Math.min(
														1,
														line().share,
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
						<Link to="/docs/$topic" params={{ topic: "deploy" }}>
							<SiteIcon name="cloud" />
							Deploy it to your account
						</Link>
					</section>
				</div>
				<div class="small-print">
					<section>
						<h2>How this is worked out</h2>
						<p>
							Cloudflare's list prices, checked on{" "}
							{new Intl.DateTimeFormat("en", {
								dateStyle: "long",
								timeZone: "UTC",
							}).format(new Date(checked))}
							, and a month of 30 days. Workers Paid is{" "}
							{money.format(paidPlan)} a month. We guess on the
							high side:
						</p>
						<ul>
							<li>
								Each person makes 200 requests a day, and each
								request takes 10 ms of computing.
							</li>
							<li>
								Each change to an issue writes 17 database rows
								and is fetched by everyone with that team open,
								up to 20 people.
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
						<h2>What it leaves out</h2>
						<ul>
							<li>
								Anything else in the same Cloudflare account. It
								shares the same allowances.
							</li>
							<li>
								Workers Free stops a request after 10 ms of
								computing. We haven't measured every page
								against that, and merging a large pull request
								can need more.
							</li>
							<li>
								Databases over 5 GB, sign-in emails, domains and
								tax.
							</li>
							<li>
								Cloudflare plans to charge for repositories too:
								up to 1,000 on Free and 100,000 on Paid would
								cost nothing extra.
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
