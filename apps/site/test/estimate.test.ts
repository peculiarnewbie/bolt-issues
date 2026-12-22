import { expect, test } from "bun:test";
import {
	bill,
	freeUpTo,
	usageOf,
	type Team,
	type Usage,
} from "../src/estimate";

const nothing: Usage = {
	requests: 0,
	cpuMs: 0,
	rowsRead: 0,
	rowsWritten: 0,
	databaseGb: 0,
	objectRequests: 0,
	objectGbs: 0,
	gitOperations: 0,
	gitGb: 0,
	largestRepoGb: 0,
	fileGb: 0,
	fileReads: 0,
	dynamicWorkers: 0,
};
const small: Team = {
	people: 10,
	changes: 200,
	git: 50,
	largest: 0.02,
	code: 0.05,
	files: 5,
	views: 1000,
	apps: 5,
	calls: 1000,
};

const limits = ({ over }: ReturnType<typeof bill>) =>
	over.map(({ meter }) => meter.key);

test("matches the worked examples on Cloudflare's Workers pricing page", () => {
	const workers = (requests: number) =>
		bill({ ...nothing, requests, cpuMs: requests * 7 }).total;
	expect(workers(15e6)).toBeCloseTo(8);
	expect(workers(100e6)).toBeCloseTo(45.4);
});

test("rounds up where Cloudflare does", () => {
	// 1.1 GB past the allowance is billed as 2.
	expect(bill({ ...nothing, fileGb: 11.1 }).total).toBeCloseTo(0.037);
	expect(
		bill({ ...nothing, objectGbs: 900_000, dynamicWorkers: 1 }).total,
	).toBeCloseTo(17.5);
});

test("a small team pays nothing until it needs Workers Paid", () => {
	const all = ["issues", "git", "media"] as const;
	expect(bill(usageOf(all, small))).toMatchObject({ paid: false, total: 0 });
	const apps = bill(usageOf(["git", "apps"], small));
	expect(apps).toMatchObject({ paid: true, total: 5 });
	expect(limits(apps)).toEqual(["dynamicWorkers"]);
	const code = bill(usageOf(["git"], { ...small, code: 0.5 }));
	expect(limits(code)).toEqual(["gitGb"]);
	// Stored files cost the same on either plan.
	const files = bill(usageOf(["media"], { ...small, files: 100 }));
	expect(files.paid).toBe(false);
	expect(files.total).toBeCloseTo(90 * 0.0185);
});

test("a tool that is off adds nothing", () => {
	const services = (tools: Parameters<typeof usageOf>[0]) =>
		bill(usageOf(tools, small)).lines.map(({ service }) => service);
	expect(services(["git"])).toEqual(["Workers", "D1", "Artifacts"]);
	expect(services(["media"])).toEqual(["Workers", "D1", "R2"]);
});

test("Free ends exactly at its limits, and each one can end it", () => {
	const at: Partial<Usage> = {
		requests: 100_000 * 30,
		rowsRead: 5e6 * 30,
		rowsWritten: 100_000 * 30,
		databaseGb: 0.5,
		objectRequests: 100_000 * 30,
		objectGbs: 13_000 * 30,
		gitOperations: 1000 * 30,
		gitGb: 0.1,
		largestRepoGb: 0.032,
	};
	expect(bill({ ...nothing, ...at })).toMatchObject({
		paid: false,
		total: 0,
	});
	for (const [key, value] of Object.entries(at)) {
		const over = bill({ ...nothing, ...at, [key]: value * 1.01 });
		expect(limits(over)).toEqual([key as keyof Usage]);
		expect(over.plan).toBe(5);
	}
});

test("on Paid, the allowances are Paid's", () => {
	const git = { ...nothing, gitOperations: 600 * 30 };
	expect(bill(git).lines[0]!.closest).toMatchObject({
		period: "day",
		used: 600,
		allowed: 1000,
	});
	// Free allows more Git in a month than Paid includes, so the same use
	// costs something once anything else needs Paid.
	const paid = bill({ ...git, dynamicWorkers: 1 });
	expect(paid.lines[0]!.closest).toMatchObject({
		period: "month",
		used: 18_000,
		allowed: 10_000,
	});
	expect(paid.total).toBeCloseTo(5 + 8 * 0.15);
});

test("finds where a slider leaves Free", () => {
	const steps = [0.01, 0.032, 0.05];
	expect(freeUpTo(["git"], small, "largest", steps)).toBe(1);
	expect(freeUpTo(["issues"], small, "largest", steps)).toBe(2);
	// The same when something else already needs Paid.
	expect(freeUpTo(["git", "apps"], small, "largest", steps)).toBe(1);
});
