import type { Tool } from "./services";

/** Use in the units Cloudflare limits and charges for: a month of what
 * happens, and the size of what's kept. */
export type Usage = {
	requests: number;
	cpuMs: number;
	rowsRead: number;
	rowsWritten: number;
	databaseGb: number;
	objectRequests: number;
	objectGbs: number;
	gitOperations: number;
	gitGb: number;
	largestRepoGb: number;
	fileGb: number;
	fileReads: number;
	dynamicWorkers: number;
};

export type Meter = {
	service: string;
	key: keyof Usage;
	name: string;
	/** `day` limits reset at midnight UTC. Sizes have no period. */
	kind: "count" | "size";
	/** Where Workers Free stops: per day for counts. Left out when that isn't
	 * a limit of the plan. */
	free?: number;
	/** What Workers Paid includes: per month for counts. */
	included: number;
	/** The price of each `unit` after that, or none if it can't go over. */
	price?: number;
	unit: number;
	/** Part of a unit costs as much as a whole one. */
	whole?: true;
	/** R2 is a subscription of its own, the same on both plans. */
	separate?: true;
};

const month = 30;

/** When these were last compared with the pages in `sources`. */
export const checked = "2026-12-23";
export const paidPlan = 5;
/** What one D1 database can hold on Workers Paid. */
export const largestDatabaseGb = 10;
const docs = "https://developers.cloudflare.com/";
export const sources = [
	["Workers prices", docs + "workers/platform/pricing/"],
	["Workers limits", docs + "workers/platform/limits/"],
	["D1 prices", docs + "d1/platform/pricing/"],
	["D1 limits", docs + "d1/platform/limits/"],
	["Durable Objects", docs + "durable-objects/platform/pricing/"],
	["Artifacts prices", docs + "artifacts/platform/pricing/"],
	["Artifacts limits", docs + "artifacts/platform/limits/"],
	["R2", docs + "r2/pricing/"],
	["Dynamic Workers", docs + "dynamic-workers/pricing/"],
] as const;

export const meters: Meter[] = [
	{
		service: "Workers",
		key: "requests",
		name: "requests",
		kind: "count",
		free: 100_000,
		included: 10e6,
		price: 0.3,
		unit: 1e6,
	},
	{
		service: "Workers",
		key: "cpuMs",
		name: "ms of computing",
		kind: "count",
		included: 30e6,
		price: 0.02,
		unit: 1e6,
	},
	{
		service: "D1",
		key: "rowsRead",
		name: "database rows read",
		kind: "count",
		free: 5e6,
		included: 25e9,
		price: 0.001,
		unit: 1e6,
	},
	{
		service: "D1",
		key: "rowsWritten",
		name: "database rows written",
		kind: "count",
		free: 100_000,
		included: 50e6,
		price: 1,
		unit: 1e6,
	},
	{
		service: "D1",
		key: "databaseGb",
		name: "the database",
		kind: "size",
		free: 0.5,
		included: 5,
		price: 0.75,
		unit: 1,
	},
	{
		service: "Durable Objects",
		key: "objectRequests",
		name: "live requests",
		kind: "count",
		free: 100_000,
		included: 1e6,
		price: 0.15,
		unit: 1e6,
		whole: true,
	},
	{
		service: "Durable Objects",
		key: "objectGbs",
		name: "GB-seconds of running",
		kind: "count",
		free: 13_000,
		included: 400_000,
		price: 12.5,
		unit: 1e6,
		whole: true,
	},
	{
		service: "Artifacts",
		key: "gitOperations",
		name: "Git operations",
		kind: "count",
		free: 1000,
		included: 10_000,
		price: 0.15,
		unit: 1000,
	},
	{
		service: "Artifacts",
		key: "gitGb",
		name: "all repositories",
		kind: "size",
		free: 0.1,
		included: 1,
		price: 0.5,
		unit: 1,
	},
	{
		service: "Artifacts",
		key: "largestRepoGb",
		name: "one repository",
		kind: "size",
		free: 0.032,
		included: 1,
		unit: 1,
	},
	{
		service: "Dynamic Workers",
		key: "dynamicWorkers",
		name: "app versions run",
		kind: "count",
		free: 0,
		included: 1000,
		price: 0.002,
		unit: 1,
	},
	{
		service: "R2",
		key: "fileGb",
		name: "files",
		kind: "size",
		included: 10,
		price: 0.0185,
		unit: 1,
		whole: true,
		separate: true,
	},
	{
		service: "R2",
		key: "fileReads",
		name: "file reads",
		kind: "count",
		included: 10e6,
		price: 0.36,
		unit: 1e6,
		whole: true,
		separate: true,
	},
];

/** A daily limit over a month, to compare with a monthly one. */
export const monthly = (meter: Meter, free: number) =>
	meter.kind === "count" ? free * month : free;

/** One allowance, and how much of it is used in the same period. */
export type Allowance = {
	meter: Meter;
	period: "day" | "month" | null;
	used: number;
	allowed: number;
};
export type Line = { service: string; cost: number; closest: Allowance };

const share = ({ used, allowed }: Allowance) =>
	allowed ? used / allowed : used ? Infinity : 0;
const freeOf = (usage: Usage, meter: Meter): Allowance | null =>
	meter.free === undefined
		? null
		: {
				meter,
				period: meter.kind === "count" ? "day" : null,
				used: usage[meter.key] / (meter.kind === "count" ? month : 1),
				allowed: meter.free,
			};

/**
 * What Cloudflare charges for a month. Workers Free never charges: it stops
 * at its limits. So going over any one of them means Workers Paid, and then
 * every allowance is Paid's instead, counted per month.
 */
export function bill(usage: Usage) {
	const over = meters
		.map((meter) => freeOf(usage, meter))
		.filter((item) => item !== null && share(item) > 1) as Allowance[];
	const paid = over.length > 0;
	const lines: Line[] = [];
	for (const meter of meters) {
		const used = usage[meter.key];
		if (!used) continue;
		const billed = paid || meter.separate;
		const allowance: Allowance | null = billed
			? {
					meter,
					period: meter.kind === "count" ? "month" : null,
					used,
					allowed: meter.included,
				}
			: freeOf(usage, meter);
		if (!allowance) continue;
		const units = Math.max(0, used - meter.included) / meter.unit;
		const cost = billed
			? (meter.whole ? Math.ceil(units) : units) * (meter.price ?? 0)
			: 0;
		const line = lines.find(({ service }) => service === meter.service);
		if (!line)
			lines.push({ service: meter.service, cost, closest: allowance });
		else {
			line.cost += cost;
			if (share(allowance) > share(line.closest))
				line.closest = allowance;
		}
	}
	const plan = paid ? paidPlan : 0;
	return {
		paid,
		/** What Workers Free would stop at. */
		over,
		plan,
		lines,
		total: lines.reduce((sum, { cost }) => sum + cost, plan),
	};
}

/** What the sliders set. Everything that happens is per day. */
export type Team = {
	people: number;
	changes: number;
	git: number;
	largest: number;
	code: number;
	files: number;
	views: number;
	apps: number;
	calls: number;
};

/**
 * What a team uses. The rows and bytes per issue change were measured on the
 * issue engine; the rest leans high on purpose. The page lists these.
 */
export function usageOf(tools: readonly Tool[], team: Team): Usage {
	const on = (tool: Tool, amount: number) =>
		tools.includes(tool) ? amount : 0;
	const changes = on("issues", team.changes);
	const watching = Math.min(team.people, 20);
	const git = on("git", team.git);
	const views = on("media", team.views);
	const calls = on("apps", team.calls);
	const browsing = tools.length ? team.people * 200 : 0;

	const requests =
		browsing +
		changes * (1 + watching) +
		on("issues", 24 * 60) +
		git * 2 +
		views +
		calls * 2;
	const day = {
		requests,
		cpuMs: requests * 10,
		rowsRead:
			browsing * 100 +
			changes * 25 * (1 + watching) +
			git * 50 +
			(views + calls) * 10,
		rowsWritten: changes * 17 + git * 20 + team.people * 5,
		objectRequests: changes + on("issues", team.people * 20) + calls * 2,
		objectGbs: calls * 2 * 0.1 * 0.128,
		gitOperations: git * 1.5,
		fileReads: views + calls,
		dynamicWorkers: on("apps", team.apps * 2),
	};
	const usage = Object.fromEntries(
		Object.entries(day).map(([key, amount]) => [key, amount * month]),
	) as Record<keyof typeof day, number>;
	return {
		...usage,
		// A year of history, at about 1 KB for each change.
		databaseGb: (changes * 365) / 1e6,
		gitGb: on("git", team.code),
		largestRepoGb: on("git", team.largest),
		fileGb: on("media", team.files) + on("apps", team.apps * 0.02),
	};
}

/** The same team doing more each day. What it stores for Git and files
 * doesn't grow with it. */
export const busier = (team: Team, times: number): Team => ({
	...team,
	people: Math.round(team.people * times),
	changes: team.changes * times,
	git: team.git * times,
	views: team.views * times,
	apps: Math.round(team.apps * times),
	calls: team.calls * times,
});

/**
 * The furthest step before this slider takes the team over another limit of
 * Workers Free. What is over for other reasons doesn't count.
 */
export function freeUpTo(
	tools: readonly Tool[],
	team: Team,
	key: keyof Team,
	steps: readonly number[],
) {
	const over = (value: number) =>
		bill(usageOf(tools, { ...team, [key]: value })).over.length;
	const least = over(steps[0]!);
	const first = steps.findIndex((value) => over(value) > least);
	return (first === -1 ? steps.length : first) - 1;
}
