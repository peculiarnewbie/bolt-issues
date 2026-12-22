import type { Allowance, Usage } from "./estimate";
import { count, size } from "./numbers";

/** What each Cloudflare service does here, for people who don't know them. */
export const services = [
	["Workers", "Running Kuau"],
	["D1", "Database"],
	["Durable Objects", "Live updates"],
	["Artifacts", "Git repositories"],
	["Dynamic Workers", "Running apps"],
	["R2", "Files"],
] as const;
export const plain = (service: string) =>
	services.find(([name]) => name === service)![1];

/** 1.02 times is over, so it never reads as "1×". */
const times = ({ used, allowed }: Allowance) =>
	count.format(Math.ceil((used / allowed) * 10) / 10) + "×";

/** How much of an allowance is used. */
export function share(item: Allowance) {
	const { meter, used, allowed, period } = item;
	if (meter.kind === "size")
		return `${size(used)} of ${size(allowed)}${meter.key === "largestRepoGb" ? " for the largest" : ""}`;
	const limit = period === "day" ? "the free limit" : "what's included";
	if (used > allowed) return `${times(item)} ${limit}`;
	const percent = Math.round((used / allowed) * 100);
	return `${percent < 1 ? "Under 1" : percent}% of ${limit}`;
}

const more: Partial<Record<keyof Usage, string>> = {
	requests: "the daily traffic",
	rowsRead: "the daily database reads",
	rowsWritten: "the daily database changes",
	objectRequests: "the daily live updates",
	objectGbs: "the daily running time for apps",
	gitOperations: "the daily pushes and pulls",
};
/** Why the free plan isn't enough. */
export function reason(item: Allowance) {
	const { meter, used, allowed } = item;
	const free = size(allowed);
	switch (meter.key) {
		case "dynamicWorkers":
			return "Apps only run on the paid plan.";
		case "databaseGb":
			return `A year of issues takes ${size(used)}. Free holds ${free}.`;
		case "gitGb":
			return `Your repositories take ${size(used)}. Free holds ${free}.`;
		case "largestRepoGb":
			return `One repository is ${size(used)}. Free takes up to ${free}.`;
		default:
			return `You need ${times(item)} ${more[meter.key]} Free allows.`;
	}
}
