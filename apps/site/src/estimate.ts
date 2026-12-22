import type { Tool } from "./services";

/** One month of use, in the units Cloudflare charges for. */
export type Usage = {
	requests: number;
	cpuMs: number;
	rowsRead: number;
	rowsWritten: number;
	objectRequests: number;
	objectGbs: number;
	gitOperations: number;
	gitGb: number;
	fileGb: number;
	fileReads: number;
	dynamicWorkers: number;
};

type Meter = {
	service: string;
	key: keyof Usage;
	/** What a month on Workers Free allows. Left out when it's limited in
	 * another way. */
	free?: number;
	/** What the $5 a month for Workers Paid includes. */
	included: number;
	/** The price of each `unit` after that. */
	price: number;
	unit: number;
	/** Part of a unit costs as much as a whole one. */
	whole?: true;
	/** Why someone has to leave the Free plan. */
	limit?: string;
};

const month = 30;

/** When these were last compared with the pages in `sources`. */
export const checked = "2026-12-23";
export const paidPlan = 5;
export const sources = [
	["Workers", "https://developers.cloudflare.com/workers/platform/pricing/"],
	["D1", "https://developers.cloudflare.com/d1/platform/pricing/"],
	[
		"Durable Objects",
		"https://developers.cloudflare.com/durable-objects/platform/pricing/",
	],
	[
		"Artifacts",
		"https://developers.cloudflare.com/artifacts/platform/pricing/",
	],
	["R2", "https://developers.cloudflare.com/r2/pricing/"],
	[
		"Dynamic Workers",
		"https://developers.cloudflare.com/dynamic-workers/pricing/",
	],
] as const;

const meters: Meter[] = [
	{
		service: "Workers",
		key: "requests",
		free: 100_000 * month,
		included: 10e6,
		price: 0.3,
		unit: 1e6,
		limit: "more than 100,000 requests a day",
	},
	{
		service: "Workers",
		key: "cpuMs",
		included: 30e6,
		price: 0.02,
		unit: 1e6,
	},
	{
		service: "D1",
		key: "rowsRead",
		free: 5e6 * month,
		included: 25e9,
		price: 0.001,
		unit: 1e6,
		limit: "more than 5 million database rows read a day",
	},
	{
		service: "D1",
		key: "rowsWritten",
		free: 100_000 * month,
		included: 50e6,
		price: 1,
		unit: 1e6,
		limit: "more than 100,000 database rows written a day",
	},
	{
		service: "Durable Objects",
		key: "objectRequests",
		free: 100_000 * month,
		included: 1e6,
		price: 0.15,
		unit: 1e6,
		whole: true,
		limit: "more than 100,000 live updates a day",
	},
	{
		service: "Durable Objects",
		key: "objectGbs",
		free: 13_000 * month,
		included: 400_000,
		price: 12.5,
		unit: 1e6,
		whole: true,
		limit: "long-running apps",
	},
	{
		service: "Artifacts",
		key: "gitOperations",
		free: 1000 * month,
		included: 10_000,
		price: 0.15,
		unit: 1000,
		limit: "more than 1,000 Git operations a day",
	},
	{
		service: "Artifacts",
		key: "gitGb",
		free: 0.1,
		included: 1,
		price: 0.5,
		unit: 1,
		limit: "more than 100 MB of repositories",
	},
	{
		service: "R2",
		key: "fileGb",
		included: 10,
		price: 0.0185,
		unit: 1,
		whole: true,
	},
	{
		service: "R2",
		key: "fileReads",
		included: 10e6,
		price: 0.36,
		unit: 1e6,
		whole: true,
	},
	{
		service: "Dynamic Workers",
		key: "dynamicWorkers",
		free: 0,
		included: 1000,
		price: 0.002,
		unit: 1,
		limit: "Apps",
	},
];

export type Line = {
	service: string;
	cost: number;
	/** How much of the free or included amount is used, 1 being all of it. */
	share: number;
};

/** What Cloudflare charges for a month, on the cheapest plan that fits. */
export function bill(usage: Usage) {
	const reasons = meters.flatMap(({ key, free, limit }) =>
		free !== undefined && limit && usage[key] > free ? [limit] : [],
	);
	// The one that no amount of care avoids goes first.
	reasons.sort((a, b) => Number(b === "Apps") - Number(a === "Apps"));
	const paid = reasons.length > 0;
	const lines: Line[] = [];
	for (const meter of meters) {
		const used = usage[meter.key];
		if (!used) continue;
		let line = lines.find(({ service }) => service === meter.service);
		if (!line) {
			line = { service: meter.service, cost: 0, share: 0 };
			lines.push(line);
		}
		// R2 is a subscription of its own, with the same prices on both plans.
		const billed = paid || meter.service === "R2";
		if (billed) {
			const units = Math.max(0, used - meter.included) / meter.unit;
			line.cost += (meter.whole ? Math.ceil(units) : units) * meter.price;
		}
		const allowed = billed ? meter.included : meter.free;
		if (allowed) line.share = Math.max(line.share, used / allowed);
	}
	const plan = paid ? paidPlan : 0;
	return {
		paid,
		reasons,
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
	code: number;
	files: number;
	views: number;
	apps: number;
	calls: number;
};

/**
 * What a team uses in a month. The rows per issue change were measured on the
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
		gitGb: on("git", team.code),
		fileGb: on("media", team.files) + on("apps", team.apps * 0.02),
	};
}
